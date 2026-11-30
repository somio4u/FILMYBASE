// Application-wide protection against cross-site request forgery (CSRF).
//
// Why it is needed: the login cookie is `SameSite=None; Secure` in production, because the page (Vercel) and the server (Render) are on
// different sites. So a browser attaches the cookie to a request made from ANY website, and CORS only decides who may READ the answer.
// A POST that needs no preflight (for example one with no JSON body) would be acted on.
//
// The rule for every state-changing request (anything except GET, HEAD, OPTIONS):
//   1. A genuine internal call (the server calling its own routes, proved by a per-process secret, see internalCalls.js): allowed.
//   2. An `Origin` header is present (browsers always send one on cross-origin writes): it must be EXACTLY one of the configured trusted
//      origins. "null", other sites, other ports/schemes, look-alike hosts: refused. This applies whether or not a cookie is present
//      (so an attacker also cannot log the victim into the attacker's account).
//   3. No `Origin` header and NO session cookie: nothing is cookie-authenticated, so there is nothing to forge (login page, public routes,
//      or an explicitly authenticated non-browser client using `Authorization: Bearer`). Allowed; protected routes still demand a login.
//   4. No `Origin` header but the SESSION COOKIE is present: not assumed safe. Only a request the browser itself labels as same-origin or
//      user-initiated (`Sec-Fetch-Site: same-origin | none`, a header page scripts cannot set) is allowed. Anything else is refused.
// Not used, on purpose: `Referer` (it can be stripped or absent) and any `X-Forwarded-*` header (client-controlled).
// Nothing is trusted by pattern or wildcard. This guard runs before the body is read, before the login lookup and before any route.

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
export const NATIVE_APP_SCHEMES = ["capacitor:", "ionic:"];
export const DEV_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4173", "http://127.0.0.1:4173"];

function normaliseOrigin(value) {
  const bad = () => Object.assign(new Error(`Not a valid trusted origin: ${JSON.stringify(String(value).slice(0, 80))}. Use an exact origin such as https://app.example.com (no wildcards, paths or "null").`), { code: "bad_trusted_origin" });
  if (typeof value !== "string" || !value.trim() || value.includes("*")) throw bad();
  let url;
  try { url = new URL(value.trim()); } catch { throw bad(); }
  if (url.search || url.hash || url.username || url.password) throw bad();
  // The installed phone apps (Capacitor / Ionic) call from "capacitor://localhost" or "ionic://localhost". Only those exact origins.
  if (NATIVE_APP_SCHEMES.includes(url.protocol)) {
    if (url.hostname !== "localhost" || url.port || !["", "/"].includes(url.pathname)) throw bad();
    return `${url.protocol}//localhost`;
  }
  if (!["http:", "https:"].includes(url.protocol) || url.pathname !== "/") throw bad();
  return url.origin; // lower-cased, default port removed
}

// Validates an explicit list; an invalid entry stops the server from starting rather than silently trusting something wider.
export function parseTrustedOrigins(list) {
  return [...new Set(list.map(normaliseOrigin))];
}

// FRONTEND_URL (also what CORS allows) + TRUSTED_ORIGINS (comma separated, exact origins). Local development pages are added ONLY when NODE_ENV is explicitly development or test.
export function trustedOriginsFromEnv(env) {
  const configured = [env.FRONTEND_URL, ...String(env.TRUSTED_ORIGINS ?? "").split(",")].map((s) => (s ?? "").trim()).filter(Boolean);
  // Development pages are added ONLY when NODE_ENV is explicitly "development" or "test". A missing or misspelled NODE_ENV never adds them.
  const local = env.NODE_ENV === "development" || env.NODE_ENV === "test";
  return parseTrustedOrigins([...configured, ...(local ? DEV_ORIGINS : [])]);
}

export function createCsrfGuard({ trustedOrigins, sessionCookieName, onReject = () => {} }) {
  const trusted = new Set(trustedOrigins);
  const refuse = (req, res, reason) => {
    // never log cookies or tokens; the origin text is truncated
    onReject({ method: req.method, path: String(req.path ?? "").slice(0, 120), origin: req.headers.origin === undefined ? null : String(req.headers.origin).slice(0, 100), reason });
    res.status(403).json({ error: "This request was refused because it did not come from FilmyBase.", code: "csrf_refused" });
  };
  return function csrfGuard(req, res, next) {
    if (SAFE_METHODS.has(req.method)) { next(); return; }
    if (req.internalCall) { next(); return; }
    const origin = req.headers.origin;
    if (origin !== undefined) {
      if (typeof origin === "string" && origin !== "null" && trusted.has(origin.toLowerCase())) { next(); return; }
      refuse(req, res, origin === "null" ? "null_origin" : "untrusted_origin");
      return;
    }
    if (!req.cookies?.[sessionCookieName]) { next(); return; } // no cookie-based login to abuse
    const site = req.headers["sec-fetch-site"];
    if (site === "same-origin" || site === "none") { next(); return; }
    refuse(req, res, "cookie_request_without_origin");
  };
}
