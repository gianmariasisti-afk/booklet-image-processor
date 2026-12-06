import { createHmac, timingSafeEqual } from "node:crypto";
import { ENV } from "./env";

/** The single account that owns all uploads. Kept from earlier versions so existing data stays visible. */
export const OWNER_OPEN_ID = "dev-user-local";

export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30;

export function isPasswordRequired(): boolean {
  return ENV.appPassword.length > 0;
}

function hmac(value: string): Buffer {
  return createHmac("sha256", ENV.cookieSecret).update(value).digest();
}

/** Constant-time password check. Always true when no password is configured (local development). */
export function checkPassword(candidate: string): boolean {
  if (!isPasswordRequired()) return true;
  return timingSafeEqual(hmac(`pw:${candidate}`), hmac(`pw:${ENV.appPassword}`));
}

/**
 * Short fingerprint of the current password, stored in each session. Changing
 * APP_PASSWORD changes it, which signs out every existing session.
 */
export function passwordFingerprint(): string {
  return hmac(`fp:${ENV.appPassword}`).toString("hex").slice(0, 16);
}

const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 10;
const failures = new Map<string, { count: number; resetAt: number }>();

/** Milliseconds until this client may try again, or 0 if it may try now. */
export function loginRetryAfter(clientKey: string, now = Date.now()): number {
  const entry = failures.get(clientKey);
  if (!entry || entry.resetAt <= now) return 0;
  return entry.count >= MAX_FAILURES ? entry.resetAt - now : 0;
}

export function recordLoginFailure(clientKey: string, now = Date.now()) {
  const entry = failures.get(clientKey);
  if (!entry || entry.resetAt <= now) {
    failures.set(clientKey, { count: 1, resetAt: now + WINDOW_MS });
  } else {
    entry.count++;
  }
  // Keep the map bounded.
  if (failures.size > 10_000) {
    for (const [key, value] of failures) if (value.resetAt <= now) failures.delete(key);
  }
}

export function clearLoginFailures(clientKey: string) {
  failures.delete(clientKey);
}
