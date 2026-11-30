// Phase 2.5: application-wide cross-site request protection. The login cookie is SameSite=None (page and server are on different sites), so
// a state-changing request must prove it came from a trusted site BEFORE anything is written or any AI provider is called.
// Pure HTTP tests on a tiny Express app: no database, no AI, no network beyond localhost.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import express from "express";
import cookieParser from "cookie-parser";
import { createCsrfGuard, parseTrustedOrigins, trustedOriginsFromEnv } from "../csrfGuard.js";
import { createInternalCalls } from "../internalCalls.js";

const SITE = "https://app.example.test";
const COOKIE = "session_token";
const internal = createInternalCalls({ secret: "s".repeat(64) });
let server, base, mutations, aiCalls, rejected;

test.before(async () => {
  const app = express();
  app.use(cookieParser());
  app.use((req, res, next) => { req.internalCall = internal.verify(req); next(); });
  app.use(createCsrfGuard({ trustedOrigins: parseTrustedOrigins([SITE, "http://localhost:5173"]), sessionCookieName: COOKIE, onReject: (info) => rejected.push(info) }));
  app.use(express.json());
  app.post("/api/change", (req, res) => { mutations++; res.json({ ok: true }); });
  app.put("/api/change", (req, res) => { mutations++; res.json({ ok: true }); });
  app.delete("/api/change", (req, res) => { mutations++; res.json({ ok: true }); });
  app.post("/api/ai", (req, res) => { aiCalls++; res.json({ ok: true }); }); // stands for any paid provider call
  app.get("/api/read", (req, res) => res.json({ ok: true }));
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.beforeEach(() => { mutations = 0; aiCalls = 0; rejected = []; });
test.after(() => server.close());

const call = async (method, path, { origin, cookie = false, bearer = false, headers = {} } = {}) => {
  const h = { "Content-Type": "application/json", ...headers };
  if (origin !== undefined) h.Origin = origin;
  if (cookie) h.Cookie = `${COOKIE}=${"a".repeat(64)}`;
  if (bearer) h.Authorization = `Bearer ${"b".repeat(64)}`;
  const r = await fetch(`${base}${path}`, { method, headers: h, body: method === "GET" || method === "HEAD" ? undefined : "{}" });
  return { status: r.status, json: await r.json().catch(() => null) };
};

test("1. a state-changing request from a trusted origin works, and carries on to the route", async () => {
  for (const origin of [SITE, "http://localhost:5173"]) {
    assert.equal((await call("POST", "/api/change", { origin, cookie: true })).status, 200);
  }
  assert.equal(mutations, 2);
});

test("1. cross-site state-changing requests are rejected BEFORE any write or AI call (every method)", async () => {
  for (const origin of ["https://evil.example.test", "http://app.example.test", "https://app.example.test:8443", "https://app.example.test.evil.test", "https://evil-app.example.test", "https://app.example.test/", "null", "file://", ""]) {
    for (const method of ["POST", "PUT", "DELETE"]) {
      const r = await call(method, "/api/change", { origin, cookie: true });
      assert.equal(r.status, 403, `${method} from "${origin}" must be refused`);
      assert.equal(r.json.code, "csrf_refused");
    }
    assert.equal((await call("POST", "/api/ai", { origin, cookie: true })).status, 403);
  }
  assert.equal(mutations, 0, "nothing was written"); assert.equal(aiCalls, 0, "no AI provider was reached");
  assert.ok(rejected.length > 0 && rejected.every((i) => i.reason && !JSON.stringify(i).includes(COOKIE)), "rejections are reported without cookies");
});

test("an untrusted origin is refused even with no login cookie (stops login CSRF) and with a Bearer token", async () => {
  assert.equal((await call("POST", "/api/change", { origin: "https://evil.example.test" })).status, 403);
  assert.equal((await call("POST", "/api/change", { origin: "https://evil.example.test", bearer: true })).status, 403);
  assert.equal((await call("POST", "/api/change", { origin: "https://evil.example.test", bearer: true, cookie: true })).status, 403);
  assert.equal(mutations, 0);
});

test("2. a missing Origin is NOT automatically safe when the request is cookie-authenticated", async () => {
  assert.equal((await call("POST", "/api/change", { cookie: true })).status, 403, "cookie + no Origin + no browser proof: refused");
  assert.equal((await call("POST", "/api/change", { cookie: true, headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403);
  assert.equal((await call("POST", "/api/change", { cookie: true, headers: { "Sec-Fetch-Site": "same-site" } })).status, 403);
  assert.equal((await call("POST", "/api/change", { cookie: true, bearer: true })).status, 403, "a Bearer header does not excuse a request that also carries the cookie (the cookie is what authenticates)");
  assert.equal(mutations, 0);
  // the browser itself says it is a same-origin request (a header page scripts cannot set)
  assert.equal((await call("POST", "/api/change", { cookie: true, headers: { "Sec-Fetch-Site": "same-origin" } })).status, 200);
  assert.equal((await call("POST", "/api/change", { cookie: true, headers: { "Sec-Fetch-Site": "none" } })).status, 200);
  assert.equal(mutations, 2);
});

test("2. explicitly authenticated non-browser clients and unauthenticated requests are not blocked", async () => {
  assert.equal((await call("POST", "/api/change", { bearer: true })).status, 200, "Bearer only, no cookie, no Origin");
  assert.equal((await call("POST", "/api/change", {})).status, 200, "no credentials at all (login, public routes): protected routes still answer 401 themselves");
  assert.equal(mutations, 2);
});

test("safe methods are never blocked (reading is protected by CORS, and the app has no state-changing GETs behind this guard)", async () => {
  assert.equal((await call("GET", "/api/read", { origin: "https://evil.example.test", cookie: true })).status, 200);
  assert.equal((await call("HEAD", "/api/read", { origin: "https://evil.example.test", cookie: true })).status, 200);
});

test("2. legitimate internal requests (the server calling its own routes) still work; forged internal claims do not", async () => {
  const good = internal.headers("auto_production");
  assert.equal((await call("POST", "/api/change", { cookie: true, headers: good })).status, 200, "valid secret, cookie, no Origin");
  assert.equal((await call("POST", "/api/change", { cookie: true, origin: "https://evil.example.test", headers: good })).status, 200, "an internal call is not a browser request");
  const forged = { "X-Internal-Call": "x".repeat(64), "X-Initiated-By": "auto_production" };
  assert.equal((await call("POST", "/api/change", { cookie: true, headers: forged })).status, 403, "a guessed secret is refused");
  assert.equal((await call("POST", "/api/change", { cookie: true, headers: { "X-Initiated-By": "auto_production" } })).status, 403, "the label alone proves nothing");
  assert.equal((await call("POST", "/api/change", { cookie: true, headers: { ...good, "X-Initiated-By": "somebody_else" } })).status, 403, "an unknown initiator is not trusted");
  assert.equal(mutations, 2);
});

test("configuration: explicit origins only; wildcards, paths and non-web schemes are refused at startup", () => {
  assert.deepEqual(parseTrustedOrigins(["HTTPS://App.Example.Test"]), ["https://app.example.test"]);
  assert.deepEqual(parseTrustedOrigins(["https://app.example.test:443/"]), ["https://app.example.test"], "a default port and a bare trailing slash are normalised");
  for (const bad of ["*", "https://*.example.test", "https://app.example.test/path", "ftp://x.test", "not a url", "", "null"]) {
    assert.throws(() => parseTrustedOrigins([bad]), /trusted origin/i, `"${bad}" must be refused`);
  }
  const prod = trustedOriginsFromEnv({ FRONTEND_URL: SITE, TRUSTED_ORIGINS: "https://two.example.test, https://three.example.test", NODE_ENV: "production" });
  assert.deepEqual(prod.sort(), [SITE, "https://three.example.test", "https://two.example.test"].sort());
  assert.ok(!prod.some((o) => o.includes("localhost")), "no development origins in production");
  assert.ok(trustedOriginsFromEnv({ FRONTEND_URL: SITE, NODE_ENV: "development" }).includes("http://localhost:5173"), "development keeps the local Vite page working");
  assert.throws(() => trustedOriginsFromEnv({ FRONTEND_URL: SITE, TRUSTED_ORIGINS: "*", NODE_ENV: "production" }), /trusted origin/i);
});

test("wiring: the guard is mounted before the body parser, the login lookup and every route in server.js", () => {
  const src = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const at = (needle) => { const i = src.indexOf(needle); assert.ok(i > 0, `${needle} not found`); return i; };
  const guard = at("app.use(createCsrfGuard(");
  assert.ok(at("app.use(cookieParser())") < guard, "after the cookie parser");
  assert.ok(guard < at("app.use(express.json("), "before the body parser");
  assert.ok(guard < at("req.user = await getCurrentUser(req)"), "before the session lookup");
  assert.ok(guard < at('app.post("/api/auth/login"'), "before the login route");
});
