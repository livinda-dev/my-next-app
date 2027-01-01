// src/app/api/cron/reset-instant-limit/route.ts
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { timingSafeStringEqual } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function getSupabase() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceKey =
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceKey) {
    throw new Error("Missing Supabase URL or Secret/Service Role Key");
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

export async function GET(request: Request) {
  // Fail closed: require CRON_SECRET to be configured and matched in constant time
  // Vercel Cron automatically sends `Authorization: Bearer <CRON_SECRET>`
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization") || "";
  if (!cronSecret || !timingSafeStringEqual(authHeader, `Bearer ${cronSecret}`)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const supabase = getSupabase();
    const today = getTodayCambodiaDate();

    const { data, error } = await supabase
      .from("users")
      .update({
        daily_instant_count: 0,
        last_instant_date: today,
      })
      .gt("daily_instant_count", 0)
      .select("id");

    if (error) {
      console.error("[Cron ResetInstantLimit] Supabase update error:", error.message);
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: 502 }
      );
    }

    return NextResponse.json({
      ok: true,
      message: "Daily instant news limits reset successfully",
      reset_count: data?.length ?? 0,
      cambodia_date: today,
      timestamp: new Date().toISOString(),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[Cron ResetInstantLimit] Fatal error:", message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
