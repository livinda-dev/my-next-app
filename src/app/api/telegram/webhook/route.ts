// src/app/api/telegram/webhook/route.ts
import { NextRequest } from "next/server";
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import {
  sendTelegramMessage,
  answerCallbackQuery,
  escapeTelegramHtml,
  SITE_URL,
  TelegramReplyMarkup,
} from "@/lib/telegram";
import { timingSafeStringEqual } from "@/lib/auth";

export const runtime = "nodejs";

const DEFAULT_INSTANT_NEWS_LIMIT = 2;

const BTN_INSTANT = "⚡ Instant News";
const BTN_TOPICS = "📌 My Topics";
const BTN_STATUS = "📊 My Status";
const BTN_WEBSITE = "🌐 Open Tamdan";
const BTN_HELP = "❓ Help";
const BTN_UNLINK = "🔌 Unlink";

const MAIN_REPLY_KEYBOARD: TelegramReplyMarkup = {
  keyboard: [
    [{ text: BTN_INSTANT }, { text: BTN_TOPICS }],
    [{ text: BTN_STATUS }, { text: BTN_WEBSITE }],
    [{ text: BTN_HELP }, { text: BTN_UNLINK }],
  ],
  resize_keyboard: true,
  is_persistent: true,
  input_field_placeholder: "Tap a button or type a command...",
};

function getSupabase() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceKey =
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY;

  if (!supabaseUrl || !serviceKey) {
    throw new Error("Missing Supabase URL or Service Role Key");
  }

  return createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false },
  });
}

function getTodayCambodiaDate(): string {
  return new Date().toLocaleDateString("en-CA", {
    timeZone: "Asia/Phnom_Penh",
  });
}

async function handleInstantNewsRequest(
  supabase: SupabaseClient,
  chatId: string | number
): Promise<Response> {
  try {
    // 1. Find linked user
    const { data: user, error: userErr } = await supabase
      .from("users")
      .select(
        "id, phone_number, is_active, instant_news_limit, daily_instant_count, last_instant_date"
      )
      .eq("chat_id", String(chatId))
      .maybeSingle();

    if (userErr) {
      console.error("[Telegram Instant] User lookup error:", userErr.message);
      await sendTelegramMessage(
        chatId,
        "⚠️ Could not verify your account right now. Please try again shortly.",
        { reply_markup: MAIN_REPLY_KEYBOARD }
      );
      return Response.json({ status: "db_error" });
    }

    if (!user) {
      await sendTelegramMessage(
        chatId,
        `❌ <b>Not Connected</b>\n\n` +
          `Your Telegram account is not linked to TAMDAN yet.\n\n` +
          `Please sign in and connect at: <a href="${SITE_URL}">${SITE_URL}</a>`,
        { parse_mode: "HTML" }
      );
      return Response.json({ status: "not_linked" });
    }

    if (user.is_active === false) {
      await sendTelegramMessage(
        chatId,
        "⚠️ Your TAMDAN account is currently inactive. Please contact support.",
        { reply_markup: MAIN_REPLY_KEYBOARD }
      );
      return Response.json({ status: "user_inactive" });
    }

    // 2. Ensure user has topics configured
    const { data: topicsData, error: topicsErr } = await supabase
      .from("topics")
      .select("id, topic")
      .eq("user_id", user.id)
      .maybeSingle();

    if (topicsErr) {
      console.error("[Telegram Instant] Topics lookup error:", topicsErr.message);
      await sendTelegramMessage(
        chatId,
        "⚠️ Failed to load your topics. Please try again shortly.",
        { reply_markup: MAIN_REPLY_KEYBOARD }
      );
      return Response.json({ status: "topics_error" });
    }

    const cleanedTopics = (topicsData?.topic || "")
      .split(/\r?\n/)
      .map((line: string) => line.replace(/^[•\-]\s*/, "").trim())
      .filter((line: string) => line.length > 0);

    if (!topicsData?.id || cleanedTopics.length === 0) {
      await sendTelegramMessage(
        chatId,
        `📌 <b>No Topics Found</b>\n\n` +
          `Please add at least one news topic before requesting instant news.\n\n` +
          `👉 <a href="${SITE_URL}/interest">Add your topics here</a>`,
        {
          parse_mode: "HTML",
          disable_web_page_preview: true,
          reply_markup: MAIN_REPLY_KEYBOARD,
        }
      );
      return Response.json({ status: "no_topics" });
    }

    // 3. Enforce per-user daily instant news limit (default: 2 per day in Asia/Phnom_Penh)
    const today = getTodayCambodiaDate();
    const lastDate = user.last_instant_date
      ? String(user.last_instant_date).slice(0, 10)
      : null;
    const dailyLimit =
      typeof user.instant_news_limit === "number" && user.instant_news_limit >= 0
        ? user.instant_news_limit
        : DEFAULT_INSTANT_NEWS_LIMIT;
    const usedToday = lastDate === today ? (user.daily_instant_count ?? 0) : 0;

    if (usedToday >= dailyLimit) {
      await sendTelegramMessage(
        chatId,
        `⏳ <b>Daily Instant News Limit Reached</b>\n\n` +
          `You have used <b>${usedToday}/${dailyLimit}</b> instant news requests today.\n\n` +
          `• Your instant news quota resets tomorrow.\n` +
          `• Scheduled digests will still arrive automatically at <b>7:00 AM</b> and <b>7:00 PM</b>.`,
        { parse_mode: "HTML", reply_markup: MAIN_REPLY_KEYBOARD }
      );
      return Response.json({
        status: "instant_limit_reached",
        used: usedToday,
        limit: dailyLimit,
      });
    }

    // 4. Verify n8n webhook URL is configured
    const n8nWebhookUrl = process.env.N8N_WEBHOOK_URL;
    const n8nWebhookSecret = process.env.N8N_WEBHOOK_SECRET;
    if (!n8nWebhookUrl) {
      console.error("[Telegram Instant] N8N_WEBHOOK_URL is not configured");
      await sendTelegramMessage(
        chatId,
        "⚠️ Instant news service is temporarily unavailable. Please try again later.",
        { reply_markup: MAIN_REPLY_KEYBOARD }
      );
      return Response.json({ status: "n8n_not_configured" });
    }

    // 5. Increment daily counter before triggering n8n (rollback if n8n fails)
    const nextCount = usedToday + 1;
    const { error: countErr } = await supabase
      .from("users")
      .update({
        daily_instant_count: nextCount,
        last_instant_date: today,
      })
      .eq("id", user.id);

    if (countErr) {
      console.error("[Telegram Instant] Counter update error:", countErr.message);
      await sendTelegramMessage(
        chatId,
        "⚠️ Server error while processing your request. Please try again.",
        { reply_markup: MAIN_REPLY_KEYBOARD }
      );
      return Response.json({ status: "counter_update_failed" });
    }

    // 6. Trigger n8n workflow (uses existing webhook_immediate path with topic_id)
    try {
      const n8nRes = await fetch(n8nWebhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Tamdan-Web/1.0",
          ...(n8nWebhookSecret ? { "X-N8N-Webhook-Secret": n8nWebhookSecret } : {}),
        },
        body: JSON.stringify({
          topic_id: topicsData.id,
          source: "telegram_instant",
        }),
      });

      if (!n8nRes.ok) {
        const errBody = await n8nRes.text().catch(() => "");
        console.error(
          `[Telegram Instant] n8n webhook failed (${n8nRes.status}):`,
          errBody.slice(0, 300)
        );
        // Roll back counter so the user doesn't lose a daily credit
        await supabase
          .from("users")
          .update({
            daily_instant_count: usedToday,
            last_instant_date: lastDate,
          })
          .eq("id", user.id);

        await sendTelegramMessage(
          chatId,
          "⚠️ Could not start your instant news digest right now. Your daily credit was not used — please try again in a moment.",
          { reply_markup: MAIN_REPLY_KEYBOARD }
        );
        return Response.json({ status: "n8n_failed", httpStatus: n8nRes.status });
      }
    } catch (webhookErr) {
      console.error("[Telegram Instant] n8n fetch exception:", webhookErr);
      await supabase
        .from("users")
        .update({
          daily_instant_count: usedToday,
          last_instant_date: lastDate,
        })
        .eq("id", user.id);

      await sendTelegramMessage(
        chatId,
        "⚠️ Could not reach the news engine right now. Your daily credit was not used — please try again shortly.",
        { reply_markup: MAIN_REPLY_KEYBOARD }
      );
      return Response.json({ status: "n8n_exception" });
    }

    const remaining = Math.max(0, dailyLimit - nextCount);
    await sendTelegramMessage(
      chatId,
      `⚡ <b>Generating Your Instant News Digest...</b>\n\n` +
        `Our AI is researching the latest updates for your <b>${cleanedTopics.length}</b> topic${cleanedTopics.length === 1 ? "" : "s"}. Your news will arrive here shortly (usually 30–60 seconds).\n\n` +
        `📊 Daily Instant News used: <b>${nextCount}/${dailyLimit}</b> (${remaining} remaining today)`,
      { parse_mode: "HTML", reply_markup: MAIN_REPLY_KEYBOARD }
    );

    return Response.json({
      status: "instant_triggered",
      topic_id: topicsData.id,
      used: nextCount,
      limit: dailyLimit,
      remaining,
    });
  } catch (err) {
    console.error("[Telegram Instant] Unexpected error:", err);
    await sendTelegramMessage(
      chatId,
      "⚠️ Something went wrong while requesting instant news. Please try again later.",
      { reply_markup: MAIN_REPLY_KEYBOARD }
    );
    return Response.json({ status: "error" });
  }
}

export async function GET() {
  return Response.json({
    status: "ok",
    message: "Telegram bot serverless webhook is active",
    timestamp: new Date().toISOString(),
  });
}

export async function POST(req: NextRequest) {
  try {
    // Verify Telegram secret token header (fail closed)
    const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
    if (!expectedSecret) {
      console.error("[Telegram Webhook] TELEGRAM_WEBHOOK_SECRET is not configured");
      return Response.json({ status: "misconfigured" }, { status: 500 });
    }

    const receivedSecret = req.headers.get("x-telegram-bot-api-secret-token") || "";
    if (!receivedSecret || !timingSafeStringEqual(receivedSecret, expectedSecret)) {
      return Response.json({ status: "unauthorized" }, { status: 401 });
    }

    const update = await req.json().catch(() => null);
    if (!update) {
      return Response.json({ status: "no body" }, { status: 400 });
    }

    const supabase = getSupabase();

    // ==========================================
    // 0. Handle Inline Button Callbacks (callback_query)
    // ==========================================
    if (update.callback_query) {
      const cb = update.callback_query;
      const cbChatId = cb.message?.chat?.id ?? cb.from?.id;
      const cbData = String(cb.data || "").trim();

      if (cb.id) {
        await answerCallbackQuery(
          cb.id,
          cbData === "instant_news" ? "Requesting instant news..." : undefined
        );
      }

      if (cbData === "instant_news" && cbChatId) {
        return handleInstantNewsRequest(supabase, cbChatId);
      }

      return Response.json({ status: "callback_handled" });
    }

    const message = update.message || update.edited_message;
    if (!message || !message.chat?.id) {
      return Response.json({ status: "no message" });
    }

    const chatId = message.chat.id;
    const rawText = (message.text || "").trim();
    const cmdLower = rawText.toLowerCase();

    // ==========================================
    // 1. Handle /start [one_time_token]
    // ==========================================
    if (cmdLower.startsWith("/start")) {
      const parts = rawText.split(/\s+/, 2);

      if (parts.length === 2) {
        const token = parts[1].trim();

        // Only allow verified 64-character hex one-time tokens generated from the website
        if (!/^[a-f0-9]{64}$/i.test(token)) {
          await sendTelegramMessage(
            chatId,
            `❌ <b>Invalid Connection Link</b>\n\n` +
            `For your security, manual phone linking is disabled. Please sign in at <a href="${SITE_URL}">${SITE_URL}</a> and click <b>"Connect Telegram"</b> to generate a secure one-time link.`,
            { parse_mode: "HTML" }
          );
          return Response.json({ status: "invalid_token_format" });
        }

        try {
          const { data: tokenData, error: tokenErr } = await supabase
            .from("telegram_tokens")
            .select("*")
            .eq("token", token)
            .maybeSingle();

          if (tokenErr || !tokenData) {
            await sendTelegramMessage(
              chatId,
              "❌ <b>Invalid Connection Link</b>\n\n" +
              "This link was not found. Please click <b>Connect Telegram</b> on the website to generate a fresh link.",
              { parse_mode: "HTML" }
            );
            return Response.json({ status: "invalid_token" });
          }

          if (tokenData.used) {
            await sendTelegramMessage(
              chatId,
              "⚠️ <b>Link Already Used</b>\n\n" +
              "This link has already been used. Please click <b>Connect Telegram</b> on the website to generate a fresh link.",
              { parse_mode: "HTML" }
            );
            return Response.json({ status: "token_already_used" });
          }

          const expiresAt = new Date(tokenData.expires_at);
          if (new Date() > expiresAt) {
            await sendTelegramMessage(
              chatId,
              "⌛ <b>Link Expired</b>\n\n" +
              "This connection link has expired (links are valid for 15 minutes). Please generate a fresh link from the website.",
              { parse_mode: "HTML" }
            );
            return Response.json({ status: "token_expired" });
          }

          const phoneNumber = String(tokenData.phone_number || "");
          const safePhone = escapeTelegramHtml(phoneNumber);

          // Verify that this phone number exists in the users table
          const { data: targetUser } = await supabase
            .from("users")
            .select("id, phone_number, chat_id")
            .eq("phone_number", phoneNumber)
            .maybeSingle();

          if (!targetUser) {
            await sendTelegramMessage(
              chatId,
              `❌ <b>Wrong Phone Number</b>\n\n` +
              `The phone number associated with this link (<b>${safePhone}</b>) is not registered in our database.\n\n` +
              `Please check your Profile at <a href="${SITE_URL}/profile">${SITE_URL}/profile</a> to ensure your phone number is saved correctly.`,
              { parse_mode: "HTML" }
            );
            return Response.json({ status: "phone_not_found" });
          }

          // Check if this Telegram account is already linked to a DIFFERENT phone number
          const { data: existingUser } = await supabase
            .from("users")
            .select("id, phone_number, chat_id")
            .eq("chat_id", String(chatId))
            .maybeSingle();

          if (existingUser && existingUser.phone_number !== phoneNumber) {
            const safeExistingPhone = escapeTelegramHtml(String(existingUser.phone_number || ""));
            await sendTelegramMessage(
              chatId,
              `❌ <b>Wrong Phone Number / Account Mismatch</b>\n\n` +
              `Your Telegram account is currently connected to <b>${safeExistingPhone}</b>, but you are trying to link it to <b>${safePhone}</b>.\n\n` +
              `• If you want to connect to <b>${safePhone}</b>, tap <b>${BTN_UNLINK}</b> (or send <code>/unlink</code>) first to disconnect this Telegram account, then click the link again.\n` +
              `• Or make sure you are using the Telegram account registered with that phone number.`,
              { parse_mode: "HTML", reply_markup: MAIN_REPLY_KEYBOARD }
            );
            return Response.json({ status: "phone_mismatch" });
          }

          if (existingUser && existingUser.phone_number === phoneNumber) {
            await sendTelegramMessage(
              chatId,
              `✅ <b>Already Connected!</b>\n\n` +
              `Your Telegram account is already linked to <b>${safePhone}</b>.\n\n` +
              `Daily news digests arrive at <b>7:00 AM</b> and <b>7:00 PM</b>, or tap <b>${BTN_INSTANT}</b> below anytime.`,
              { parse_mode: "HTML", reply_markup: MAIN_REPLY_KEYBOARD }
            );
            return Response.json({ status: "already_linked" });
          }

          // Link chat_id to user in users table
          const { error: updateErr } = await supabase
            .from("users")
            .update({ chat_id: String(chatId) })
            .eq("phone_number", phoneNumber);

          if (updateErr) {
            console.error("[Telegram Webhook] Failed to update chat_id:", updateErr.message);
            await sendTelegramMessage(chatId, "⚠️ Server error updating connection. Please try again.");
            return Response.json({ status: "db_error" });
          }

          // Mark token as used
          await supabase
            .from("telegram_tokens")
            .update({ used: true })
            .eq("token", token);

          await sendTelegramMessage(
            chatId,
            `✅ <b>Successfully linked to ${safePhone}!</b>\n\n` +
            `You will receive your daily personalized news summaries here at <b>7:00 AM</b> and <b>7:00 PM</b>.\n\n` +
            `Use the menu buttons below anytime to view your topics or get instant news.`,
            { parse_mode: "HTML", reply_markup: MAIN_REPLY_KEYBOARD }
          );

          return Response.json({ status: "linked_via_token" });
        } catch (tokenException) {
          console.error("[Telegram Webhook] Token verification exception:", tokenException);
          await sendTelegramMessage(chatId, "⚠️ Server error. Please try again later.");
          return Response.json({ status: "error" });
        }
      }

      // Check if user is already linked when /start is called without parameter
      try {
        const { data: existingUser } = await supabase
          .from("users")
          .select("phone_number")
          .eq("chat_id", String(chatId))
          .maybeSingle();

        if (existingUser?.phone_number) {
          const safePhone = escapeTelegramHtml(String(existingUser.phone_number));
          await sendTelegramMessage(
            chatId,
            `✅ You're already connected to TAMDAN!\n\n` +
            `Linked phone number: <b>${safePhone}</b>\n\n` +
            `You'll receive news updates automatically at <b>7:00 AM</b> and <b>7:00 PM</b> every day. Use the buttons below anytime!`,
            { parse_mode: "HTML", reply_markup: MAIN_REPLY_KEYBOARD }
          );
          return Response.json({ status: "already_linked" });
        }
      } catch (err) {
        console.error("[Telegram Webhook] Error checking existing user:", err);
      }

      // /start with no parameter
      await sendTelegramMessage(
        chatId,
        `👋 <b>Welcome to TAMDAN!</b>\n\n` +
        `To link your account:\n` +
        `1. Sign in at <a href="${SITE_URL}">${SITE_URL}</a>\n` +
        `2. Click <b>"Connect Telegram"</b> on the website`,
        { parse_mode: "HTML" }
      );
      return Response.json({ status: "start_no_param" });
    }

    // ==========================================
    // 2. Handle /instant or "⚡ Instant News"
    // ==========================================
    if (
      rawText === BTN_INSTANT ||
      cmdLower === "/instant" ||
      cmdLower.startsWith("/instant@") ||
      cmdLower === "instant" ||
      cmdLower === "instant news"
    ) {
      return handleInstantNewsRequest(supabase, chatId);
    }

    // ==========================================
    // 3. Handle /status or "📊 My Status"
    // ==========================================
    if (
      rawText === BTN_STATUS ||
      cmdLower === "/status" ||
      cmdLower === "status" ||
      cmdLower === "my status"
    ) {
      try {
        const { data: user } = await supabase
          .from("users")
          .select(
            "id, phone_number, instant_news_limit, daily_instant_count, last_instant_date"
          )
          .eq("chat_id", String(chatId))
          .maybeSingle();

        if (!user) {
          await sendTelegramMessage(
            chatId,
            `❌ <b>Not Connected</b>\n\n` +
              `Your Telegram account is not linked yet.\n\n` +
              `Sign in and connect at: <a href="${SITE_URL}">${SITE_URL}</a>`,
            { parse_mode: "HTML" }
          );
          return Response.json({ status: "not_linked" });
        }

        const today = getTodayCambodiaDate();
        const lastDate = user.last_instant_date
          ? String(user.last_instant_date).slice(0, 10)
          : null;
        const limit =
          typeof user.instant_news_limit === "number" && user.instant_news_limit >= 0
            ? user.instant_news_limit
            : DEFAULT_INSTANT_NEWS_LIMIT;
        const usedToday = lastDate === today ? (user.daily_instant_count ?? 0) : 0;
        const remaining = Math.max(0, limit - usedToday);
        const safePhone = escapeTelegramHtml(String(user.phone_number || "Not set"));

        await sendTelegramMessage(
          chatId,
          `📊 <b>Your TAMDAN Status</b>\n\n` +
            `• <b>Linked Phone:</b> ${safePhone}\n` +
            `• <b>Instant News Today:</b> ${usedToday}/${limit} used (${remaining} left)\n` +
            `• <b>Scheduled Digests:</b> 7:00 AM & 7:00 PM daily`,
          { parse_mode: "HTML", reply_markup: MAIN_REPLY_KEYBOARD }
        );
        return Response.json({ status: "status_sent" });
      } catch (err) {
        console.error("[Telegram Webhook] Status error:", err);
        await sendTelegramMessage(chatId, "⚠️ Failed to load your status. Please try again.", {
          reply_markup: MAIN_REPLY_KEYBOARD,
        });
        return Response.json({ status: "error" });
      }
    }

    // ==========================================
    // 4. Handle "🌐 Open Tamdan"
    // ==========================================
    if (rawText === BTN_WEBSITE || cmdLower === "open tamdan") {
      await sendTelegramMessage(
        chatId,
        `🌐 <b>Quick Links to TAMDAN</b>\n\n` +
          `• <a href="${SITE_URL}/interest">🎯 Manage Your Topics</a>\n` +
          `• <a href="${SITE_URL}/edition">📰 Read Past Editions</a>\n` +
          `• <a href="${SITE_URL}/explore">🔥 Explore Trending News</a>\n` +
          `• <a href="${SITE_URL}/profile">👤 Account & Profile</a>`,
        {
          parse_mode: "HTML",
          disable_web_page_preview: true,
          reply_markup: MAIN_REPLY_KEYBOARD,
        }
      );
      return Response.json({ status: "links_sent" });
    }

    // ==========================================
    // 5. Handle /help or "❓ Help"
    // ==========================================
    if (rawText === BTN_HELP || cmdLower === "/help" || cmdLower === "help") {
      await sendTelegramMessage(
        chatId,
        `🤖 <b>TAMDAN News Bot Commands</b>\n\n` +
        `• <b>${BTN_INSTANT}</b> (<code>/instant</code>) — Get an instant news digest now (up to 2/day)\n` +
        `• <b>${BTN_TOPICS}</b> (<code>/topics</code>) — View your active news topics\n` +
        `• <b>${BTN_STATUS}</b> (<code>/status</code>) — Check your connection & daily quota\n` +
        `• <b>${BTN_WEBSITE}</b> — Quick links to TAMDAN web\n` +
        `• <b>${BTN_UNLINK}</b> (<code>/unlink</code>) — Disconnect this Telegram account\n\n` +
        `📰 <b>About TAMDAN:</b>\n` +
        `We curate AI-summarized news digests every day at 7:00 AM & 7:00 PM based on your selected interests.`,
        { parse_mode: "HTML", reply_markup: MAIN_REPLY_KEYBOARD }
      );
      return Response.json({ status: "help_sent" });
    }

    // ==========================================
    // 6. Handle /topics or "📌 My Topics"
    // ==========================================
    if (
      rawText === BTN_TOPICS ||
      cmdLower === "/topics" ||
      cmdLower === "/mytopics" ||
      cmdLower === "topics" ||
      cmdLower === "my topics"
    ) {
      try {
        const { data: user } = await supabase
          .from("users")
          .select("id, phone_number")
          .eq("chat_id", String(chatId))
          .maybeSingle();

        if (!user) {
          await sendTelegramMessage(
            chatId,
            `❌ <b>Not Connected</b>\n\n` +
            `Your Telegram account is not linked to TAMDAN yet.\n\n` +
            `Please sign in and connect at: <a href="${SITE_URL}">${SITE_URL}</a>`,
            { parse_mode: "HTML" }
          );
          return Response.json({ status: "not_linked" });
        }

        const { data: topicsData } = await supabase
          .from("topics")
          .select("topic")
          .eq("user_id", user.id)
          .maybeSingle();

        const rawTopics = topicsData?.topic || "";
        const cleanedTopics = rawTopics
          .split(/\r?\n/)
          .map((line: string) => line.replace(/^[•\-]\s*/, "").trim())
          .filter((line: string) => line.length > 0);

        if (cleanedTopics.length > 0) {
          const topicBullets = cleanedTopics
            .map((t: string) => `• <b>${escapeTelegramHtml(t)}</b>`)
            .join("\n");
          await sendTelegramMessage(
            chatId,
            `📌 <b>Your Subscribed Topics:</b>\n\n` +
            `${topicBullets}\n\n` +
            `⏰ <i>Daily personalized news digests are delivered at 7:00 AM & 7:00 PM.</i>\n\n` +
            `👉 <a href="${SITE_URL}/interest">Click here to edit your topics</a>`,
            {
              parse_mode: "HTML",
              disable_web_page_preview: true,
              reply_markup: MAIN_REPLY_KEYBOARD,
            }
          );
        } else {
          await sendTelegramMessage(
            chatId,
            `📌 <b>No Topics Found</b>\n\n` +
            `You haven't added any topics yet!\n\n` +
            `👉 <a href="${SITE_URL}/interest">Click here to choose your news topics</a>`,
            {
              parse_mode: "HTML",
              disable_web_page_preview: true,
              reply_markup: MAIN_REPLY_KEYBOARD,
            }
          );
        }

        return Response.json({ status: "topics_sent" });
      } catch (err) {
        console.error("[Telegram Webhook] Error fetching topics:", err);
        await sendTelegramMessage(chatId, "⚠️ Failed to fetch your topics. Please try again later.", {
          reply_markup: MAIN_REPLY_KEYBOARD,
        });
        return Response.json({ status: "error" });
      }
    }

    // ==========================================
    // 7. Handle /unlink or "🔌 Unlink"
    // ==========================================
    if (rawText === BTN_UNLINK || cmdLower === "/unlink" || cmdLower === "unlink") {
      try {
        const { data: userToUnlink } = await supabase
          .from("users")
          .select("id, phone_number")
          .eq("chat_id", String(chatId))
          .maybeSingle();

        if (!userToUnlink) {
          await sendTelegramMessage(
            chatId,
            "ℹ️ This Telegram account is not currently linked to any TAMDAN account.",
            { reply_markup: { remove_keyboard: true } }
          );
          return Response.json({ status: "not_linked" });
        }

        await supabase
          .from("users")
          .update({ chat_id: null })
          .eq("id", userToUnlink.id);

        const safePhone = escapeTelegramHtml(String(userToUnlink.phone_number || ""));
        await sendTelegramMessage(
          chatId,
          `✅ <b>Unlinked successfully!</b>\n\n` +
          `Your Telegram account has been disconnected from <b>${safePhone}</b>.\n\n` +
          `You can reconnect anytime from the website: <a href="${SITE_URL}">${SITE_URL}</a>`,
          { parse_mode: "HTML", reply_markup: { remove_keyboard: true } }
        );
        return Response.json({ status: "unlinked" });
      } catch (unlinkErr) {
        console.error("[Telegram Webhook] Unlink error:", unlinkErr);
        await sendTelegramMessage(chatId, "⚠️ Failed to unlink account. Please try again.");
        return Response.json({ status: "error" });
      }
    }

    // ==========================================
    // 8. Default Reply (HTML-escaped)
    // ==========================================
    await sendTelegramMessage(
      chatId,
      `You said: ${escapeTelegramHtml(rawText)}\n\n` +
      `Tap a menu button below or type <b>/help</b> to see all commands.`,
      { parse_mode: "HTML", reply_markup: MAIN_REPLY_KEYBOARD }
    );

    return Response.json({ status: "ok" });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[Telegram Webhook] Fatal error:", message);
    return Response.json({ status: "fatal_error", error: message }, { status: 500 });
  }
}
