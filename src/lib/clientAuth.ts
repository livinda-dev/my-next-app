// src/lib/clientAuth.ts
"use client";

import { decodeJwtPayload } from "@/lib/auth";

const AUTH_STORAGE_KEYS = [
  "session",
  "currentEmail",
  "currentIdToken",
  "userId",
  "email",
  "username",
  "user",
  "phone_number",
];

let isAutoLoggingOut = false;

/**
 * Checks whether a JWT token is malformed or past its `exp` claim.
 */
export function isTokenExpired(token?: string | null): boolean {
  if (!token || typeof token !== "string") return true;
  const claims = decodeJwtPayload<{ exp?: number }>(token);
  if (!claims) return true;
  if (typeof claims.exp === "number") {
    const nowSec = Math.floor(Date.now() / 1000);
    return claims.exp <= nowSec;
  }
  return false;
}

/**
 * Clears all auth state from localStorage and asks the server to clear the HttpOnly session cookie.
 */
export function clearClientSession(): void {
  if (typeof window === "undefined") return;
  try {
    for (const key of AUTH_STORAGE_KEYS) {
      localStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }

  // Clear HttpOnly session cookie on server (fire-and-forget)
  try {
    fetch("/api/auth/logout", {
      method: "POST",
      keepalive: true,
    }).catch(() => {});
  } catch {
    // ignore network errors during logout
  }
}

/**
 * Automatically logs out a user when their session token is expired or rejected with 401.
 * Deduplicated so multiple concurrent 401 responses only trigger one redirect.
 */
export function forceAutoLogout(): void {
  if (typeof window === "undefined" || isAutoLoggingOut) return;
  isAutoLoggingOut = true;

  clearClientSession();

  // Redirect to home with a session_expired flag so NavBar can prompt re-login cleanly
  window.location.replace("/?session_expired=1");
}
