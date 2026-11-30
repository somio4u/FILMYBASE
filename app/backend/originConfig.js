// The ONE place that decides which web addresses (origins) may talk to this server, and how the login cookie is set.
// CORS, the cross-site-request guard (csrfGuard.js), the security headers and the cookie flags all read this result, so they
// can never disagree. Phase 2.6.
//
// Rules:
//  * The mode is "development" or "test" ONLY when NODE_ENV says exactly that. A missing, empty or misspelled NODE_ENV means
//    PRODUCTION (the strict mode). Development addresses (localhost:5173 ...) are trusted only in development/test.
//  * In production FRONTEND_URL is required and must be an https address. TRUSTED_ORIGINS (comma separated) adds more exact
//    origins; each must be https, or the installed phone app origin capacitor://localhost / ionic://localhost.
//  * Wildcards, paths, queries, credentials, "null" and other schemes are refused.
//  * If the configuration is missing or invalid, resolveSecurityConfig THROWS and the server must not start. The hosting
//    provider then keeps the previous working version running instead of serving with a weak configuration.
import { DEV_ORIGINS, NATIVE_APP_SCHEMES, parseTrustedOrigins } from "./csrfGuard.js";

export class SecurityConfigError extends Error {
  constructor(message) { super(message); this.name = "SecurityConfigError"; }
}

const DEFAULT_DEV_FRONTEND = "http://localhost:5173";
const list = (value) => String(value ?? "").split(",").map((s) => s.trim()).filter(Boolean);

function parseOne(name, value) {
  // never put the offending value in the message: it may contain a password inside a URL
  try { return parseTrustedOrigins([value])[0]; }
  catch { throw new SecurityConfigError(`${name} is not a valid origin. Use an exact address such as https://app.example.com (no wildcard, path, username or "null").`); }
}

export function resolveSecurityConfig(env = process.env) {
  const nodeEnv = typeof env.NODE_ENV === "string" ? env.NODE_ENV : "";
  const mode = nodeEnv === "development" || nodeEnv === "test" ? nodeEnv : "production";
  const production = mode === "production";

  const frontendRaw = String(env.FRONTEND_URL ?? "").trim();
  if (production && !frontendRaw) {
    throw new SecurityConfigError(
      "FRONTEND_URL is not set, and this server is in production mode" +
      (nodeEnv ? "." : " because NODE_ENV is not set. (For local development add NODE_ENV=development to app/backend/.env.)") +
      " Set FRONTEND_URL to the exact https address of the web app, for example https://your-app.vercel.app."
    );
  }
  const frontendUrl = frontendRaw ? parseOne("FRONTEND_URL", frontendRaw) : DEFAULT_DEV_FRONTEND;
  const extra = list(env.TRUSTED_ORIGINS).map((value) => parseOne("TRUSTED_ORIGINS", value));

  if (production) {
    const mustBeSecure = (name, origin) => {
      if (origin.startsWith("https://")) return;
      if (name === "TRUSTED_ORIGINS" && NATIVE_APP_SCHEMES.some((scheme) => origin.startsWith(`${scheme}//`))) return;
      throw new SecurityConfigError(`${name} must be an https address in production${name === "FRONTEND_URL" ? " (not localhost or http)" : ""}.`);
    };
    mustBeSecure("FRONTEND_URL", frontendUrl);
    extra.forEach((origin) => mustBeSecure("TRUSTED_ORIGINS", origin));
  }

  const trustedOrigins = [...new Set([frontendUrl, ...extra, ...(production ? [] : DEV_ORIGINS)])];
  return {
    mode,
    production,
    frontendUrl,
    trustedOrigins,
    // The web page and the server are on different sites in production (Vercel / Render), so the cookie must be SameSite=None and Secure.
    cookie: production ? { secure: true, sameSite: "none" } : { secure: false, sameSite: "lax" },
    hsts: production,
  };
}

// Options for the `cors` package: exactly the trusted origins, reflected one at a time, with cookies allowed.
// A request with no Origin header (a Bearer-token client, the server's own calls) is not a browser cross-site read: no CORS headers are needed.
export function createCorsOptions(config) {
  const trusted = new Set(config.trustedOrigins);
  return {
    origin: (origin, callback) => callback(null, origin !== undefined && trusted.has(String(origin).toLowerCase()) ? origin : false),
    credentials: true,
    exposedHeaders: ["Content-Disposition"], // the page reads the file name of a download from this header
  };
}
