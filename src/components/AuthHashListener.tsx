"use client";

import { useEffect } from "react";
import { useRouter, usePathname } from "next/navigation";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { forceAutoLogout, isTokenExpired } from "@/lib/clientAuth";

const AUTH_EXEMPT_API_PATHS = [
  "/api/auth/login",
  "/api/auth/signup",
  "/api/auth/reset-password",
  "/api/auth/magic-login",
  "/api/auth/logout",
  "/api/auth/resend-verification",
];

function isProtectedApiUrl(input: RequestInfo | URL): boolean {
  try {
    const rawUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
        ? input.href
        : input.url;

    const url = new URL(rawUrl, window.location.origin);
    if (url.origin !== window.location.origin) return false;
    if (!url.pathname.startsWith("/api/")) return false;
    return !AUTH_EXEMPT_API_PATHS.some((exempt) =>
      url.pathname.startsWith(exempt)
    );
  } catch {
    return false;
  }
}

export default function AuthHashListener() {
  const router = useRouter();
  const pathname = usePathname();

  // 1. Proactive client-side check: auto-logout immediately if stored session token is expired/corrupt
  useEffect(() => {
    if (typeof window === "undefined") return;
    const raw = localStorage.getItem("session");
    if (!raw) return;

    try {
      const session = JSON.parse(raw) as { id_token?: string; access_token?: string; exp?: number };
      const token = session.id_token || session.access_token;
      const nowSec = Math.floor(Date.now() / 1000);
      const sessionExpExpired =
        typeof session.exp === "number" && session.exp <= nowSec;

      if (!token || sessionExpExpired || isTokenExpired(token)) {
        forceAutoLogout();
      }
    } catch {
      forceAutoLogout();
    }
  }, [pathname]);

  // 2. Global fetch interceptor: auto-logout whenever any protected /api/* call returns 401
  useEffect(() => {
    if (typeof window === "undefined") return;

    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await originalFetch(input, init);

      if (
        response.status === 401 &&
        isProtectedApiUrl(input) &&
        localStorage.getItem("session")
      ) {
        forceAutoLogout();
      }

      return response;
    };

    return () => {
      window.fetch = originalFetch;
    };
  }, []);

  // 3. Handle Supabase Auth hash callbacks (recovery / magiclink)
  useEffect(() => {
    if (typeof window === "undefined") return;

    const hash = window.location.hash.substring(1);
    if (!hash) return;

    const hashParams = new URLSearchParams(hash);
    const type = (hashParams.get("type") || "").toLowerCase();

    // Avoid infinite redirect loops if already on callback or reset-password
    if (pathname?.startsWith("/auth/callback") || pathname?.startsWith("/auth/reset-password")) {
      return;
    }

    if (type === "recovery") {
      router.replace(`/auth/reset-password${window.location.hash}`);
      return;
    }

    if (type === "magiclink" || type === "signup" || hashParams.has("access_token")) {
      if (type === "magiclink") {
        router.replace(`/auth/callback${window.location.hash}`);
      }
    }
  }, [pathname, router]);

  useEffect(() => {
    try {
      const supabase = getSupabaseBrowserClient();
      const { data } = supabase.auth.onAuthStateChange((event) => {
        if (event === "PASSWORD_RECOVERY") {
          if (!window.location.pathname.startsWith("/auth/reset-password")) {
            router.push(`/auth/reset-password${window.location.hash}`);
          }
        }
      });

      return () => {
        data.subscription.unsubscribe();
      };
    } catch (e) {
      console.warn("[AuthHashListener] Initialization warning:", e);
    }
  }, [router]);

  return null;
}
