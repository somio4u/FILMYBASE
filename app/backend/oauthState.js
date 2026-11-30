// One-time "state" for the Google Contacts sign-in (Phase 2.6). The sign-in ends with Google sending the browser back to
// a GET address that saves the new Google tokens, so that address must only accept a visit that THIS browser started:
// otherwise anyone could post a link that connects their own Google account to the app. The start of the sign-in sets
// a short-lived cookie and remembers the same random value; the return must present both, once.
import crypto from "node:crypto";

export const OAUTH_STATE_COOKIE = "oauth_state";
const TTL_MS = 10 * 60 * 1000;

export function createOAuthState({ now = () => Date.now(), random = () => crypto.randomBytes(24).toString("hex") } = {}) {
  const pending = new Map();
  const sweep = () => { for (const [value, expires] of pending) if (expires < now()) pending.delete(value); };
  return {
    // returns the state value to send to Google; the caller also sets it as the cookie
    issue() {
      sweep();
      const value = random();
      pending.set(value, now() + TTL_MS);
      return value;
    },
    // true only when the cookie and the returned state match, were issued here and are unused and unexpired. Consumes it.
    consume(cookieValue, stateValue) {
      sweep();
      if (!cookieValue || !stateValue || cookieValue !== stateValue) return false;
      const expires = pending.get(stateValue);
      pending.delete(stateValue);
      return Boolean(expires && expires >= now());
    },
    size: () => pending.size,
  };
}

export const oauthStateCookieOptions = (secure) => ({ httpOnly: true, sameSite: "lax", secure, maxAge: TTL_MS, path: "/api/auth/google" });
