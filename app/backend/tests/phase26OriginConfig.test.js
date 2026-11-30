// Phase 2.6 (R3): one origin configuration drives CORS, the cross-site-request guard and the cookie flags.
// Missing or invalid production configuration must stop the server, never silently trust development addresses.
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import cookieParser from "cookie-parser";
import { resolveSecurityConfig, SecurityConfigError, createCorsOptions } from "../originConfig.js";
import { createCsrfGuard } from "../csrfGuard.js";

const PROD = { NODE_ENV: "production", FRONTEND_URL: "https://app.example.test" };
const DEV_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4173", "http://127.0.0.1:4173"];

test("production trusts only what is configured; development addresses are not added", () => {
  const c = resolveSecurityConfig({ ...PROD, TRUSTED_ORIGINS: "https://admin.example.test, capacitor://localhost" });
  assert.equal(c.mode, "production");
  assert.deepEqual(c.trustedOrigins.sort(), ["capacitor://localhost", "https://admin.example.test", "https://app.example.test"]);
  for (const dev of DEV_ORIGINS) assert.equal(c.trustedOrigins.includes(dev), false);
  assert.deepEqual(c.cookie, { secure: true, sameSite: "none" });
  assert.equal(c.hsts, true);
});

test("a MISSING, empty or misspelled NODE_ENV is treated as production, never as development", () => {
  for (const NODE_ENV of [undefined, "", "prod", "Production ", "staging", "devel"]) {
    assert.throws(() => resolveSecurityConfig({ NODE_ENV }), SecurityConfigError, `NODE_ENV=${JSON.stringify(NODE_ENV)} with no FRONTEND_URL must refuse`);
    const c = resolveSecurityConfig({ NODE_ENV, FRONTEND_URL: "https://app.example.test" });
    assert.equal(c.mode, "production");
    assert.equal(c.trustedOrigins.includes("http://localhost:5173"), false, "dev origin must not become trusted");
    assert.equal(c.cookie.secure, true);
  }
});

test("production refuses to start without a valid https FRONTEND_URL, with a message that names the fix", () => {
  const refuses = (env, pattern) => assert.throws(() => resolveSecurityConfig(env), (e) => e instanceof SecurityConfigError && pattern.test(e.message));
  refuses({ NODE_ENV: "production" }, /FRONTEND_URL/);
  refuses({ NODE_ENV: "production", FRONTEND_URL: "not a url" }, /FRONTEND_URL/);
  refuses({ NODE_ENV: "production", FRONTEND_URL: "http://app.example.test" }, /https/);
  refuses({ NODE_ENV: "production", FRONTEND_URL: "https://*.example.test" }, /FRONTEND_URL/);
  refuses({ NODE_ENV: "production", FRONTEND_URL: "http://localhost:5173" }, /https|localhost/);
  refuses({ ...PROD, TRUSTED_ORIGINS: "https://ok.example.test,*" }, /TRUSTED_ORIGINS/);
  refuses({ ...PROD, TRUSTED_ORIGINS: "http://other.example.test" }, /https/);
  refuses({ ...PROD, TRUSTED_ORIGINS: "https://a.example.test/path" }, /TRUSTED_ORIGINS/);
  refuses({ ...PROD, TRUSTED_ORIGINS: "null" }, /TRUSTED_ORIGINS/);
  refuses({ ...PROD, TRUSTED_ORIGINS: "ftp://a.example.test" }, /TRUSTED_ORIGINS/);
  refuses({ ...PROD, TRUSTED_ORIGINS: "capacitor://evil.example.test" }, /TRUSTED_ORIGINS/);
});

test("error messages never echo a secret-looking value back", () => {
  const secret = ["hunter", "2-secret"].join("");
  try { resolveSecurityConfig({ NODE_ENV: "production", FRONTEND_URL: `https://user:${secret}@app.example.test` }); assert.fail("should refuse credentials in a URL"); }
  catch (e) { assert.ok(e instanceof SecurityConfigError); assert.equal(e.message.includes(secret), false); }
});

test("development and test only: dev addresses are added and the default front end is the Vite server", () => {
  for (const NODE_ENV of ["development", "test"]) {
    const c = resolveSecurityConfig({ NODE_ENV });
    assert.equal(c.mode, NODE_ENV);
    assert.equal(c.frontendUrl, "http://localhost:5173");
    for (const dev of DEV_ORIGINS) assert.ok(c.trustedOrigins.includes(dev));
    assert.deepEqual(c.cookie, { secure: false, sameSite: "lax" });
    assert.equal(c.hsts, false);
  }
  assert.throws(() => resolveSecurityConfig({ NODE_ENV: "development", FRONTEND_URL: "javascript:alert(1)" }), SecurityConfigError);
});

test("origins are normalised to exact origins (case and default port)", () => {
  const c = resolveSecurityConfig({ NODE_ENV: "production", FRONTEND_URL: "HTTPS://App.Example.Test:443/" });
  assert.deepEqual(c.trustedOrigins, ["https://app.example.test"]);
});

// ---- the same list is what CORS and the guard really use, over real HTTP ----------------------------------------------------------------
async function serve(env) {
  const config = resolveSecurityConfig(env);
  const { default: cors } = await import("cors");
  const app = express();
  app.use(cors(createCorsOptions(config)));
  app.use(cookieParser());
  app.use(createCsrfGuard({ trustedOrigins: config.trustedOrigins, sessionCookieName: "session_token" }));
  app.use(express.json());
  app.get("/ping", (req, res) => res.json({ ok: true }));
  app.post("/act", (req, res) => res.json({ acted: true }));
  const server = app.listen(0);
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

test("CORS and the guard accept and refuse exactly the same origins", async () => {
  const { server, base } = await serve({ ...PROD, TRUSTED_ORIGINS: "capacitor://localhost" });
  try {
    for (const [origin, trusted] of [
      ["https://app.example.test", true], ["capacitor://localhost", true],
      ["https://evil.example.test", false], ["http://localhost:5173", false], ["null", false], ["https://app.example.test.evil.test", false], ["http://app.example.test", false],
    ]) {
      const preflight = await fetch(`${base}/act`, { method: "OPTIONS", headers: { Origin: origin, "Access-Control-Request-Method": "POST" } });
      const allowed = preflight.headers.get("access-control-allow-origin");
      assert.equal(allowed === origin, trusted, `CORS for ${origin}`);
      if (trusted) assert.equal(preflight.headers.get("access-control-allow-credentials"), "true");
      const post = await fetch(`${base}/act`, { method: "POST", headers: { Origin: origin } });
      assert.equal(post.status === 200, trusted, `guard for ${origin}`);
    }
  } finally { server.close(); }
});

test("no Origin header (a Bearer-token app, the server's own calls, curl) is not blocked by CORS; cookie requests without a browser-proven origin still are", async () => {
  const { server, base } = await serve(PROD);
  try {
    assert.equal((await fetch(`${base}/ping`)).status, 200);
    assert.equal((await fetch(`${base}/act`, { method: "POST", headers: { Authorization: "Bearer abc" } })).status, 200);
    assert.equal((await fetch(`${base}/act`, { method: "POST", headers: { Cookie: "session_token=abc" } })).status, 403);
  } finally { server.close(); }
});
