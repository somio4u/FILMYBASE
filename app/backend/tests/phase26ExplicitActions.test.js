// Phase 2.6 (R1): the explicit actions that replaced "opening a page starts the AI" are POSTs that need a login and pass the
// cross-site-request guard, and they start the AI only when they are really asked to. All AI is a counted stub.
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import cookieParser from "cookie-parser";
import fs from "node:fs";
import { registerMaintenanceRoutes } from "../maintenanceRoutes.js";
import { createCsrfGuard } from "../csrfGuard.js";
import { resolveSecurityConfig } from "../originConfig.js";

const SITE = "https://app.example.test";
const config = resolveSecurityConfig({ NODE_ENV: "production", FRONTEND_URL: SITE });
const PAST = new Date(Date.now() - 60 * 60 * 1000).toISOString();

// a small in-memory stand-in for the database: just the rows these routes read
const projects = new Map();
const fakeDb = { query: async (sql, params) => {
  if (/FROM ai_movie_projects/.test(sql)) return { rows: projects.has(Number(params[0])) ? [projects.get(Number(params[0]))] : [] };
  if (/FROM script_breakdowns/.test(sql)) return { rows: Number(params[0]) === 7 ? [{ id: 7, scene_list_id: 70, content: {} }] : [] };
  if (/FROM scene_lists/.test(sql)) return { rows: [{ id: 70, content: {} }] };
  throw new Error(`unexpected query ${sql}`);
} };

let server, base, calls;
const reset = () => { calls = { revive: 0, briefs: 0, cards: 0, writing: 0, breakdown: 0 }; };
// stand-in login: a valid session cookie or a Bearer token means a logged-in admin
const login = (role) => (req, res, next) => {
  const ok = req.cookies?.session_token === "good" || req.headers.authorization === "Bearer good";
  if (!ok) { res.status(401).json({ error: "Please log in." }); return; }
  req.user = { id: 1, role: role ?? "admin" };
  next();
};

test.before(() => {
  reset();
  const app = express();
  app.use(cookieParser());
  app.use(createCsrfGuard({ trustedOrigins: config.trustedOrigins, sessionCookieName: "session_token" }));
  app.use(express.json());
  registerMaintenanceRoutes(app, fakeDb, {
    requireRole: (...roles) => login(roles[0]), requireLogin: login(),
    userOwnsSceneList: async (user, id) => Number(id) === 70 && user.id === 1,
    stuckMs: 10 * 60 * 1000,
    reviveStuckBeats: async (id, beats) => { calls.revive += 1; return { beats, revived: beats.some((b) => b.status === "generating") }; },
    startDialogueBriefs: () => { calls.briefs += 1; }, startSceneCards: () => { calls.cards += 1; },
    startScreenplayWriting: () => { calls.writing += 1; }, startBreakdownBackfill: () => { calls.breakdown += 1; return "in_progress"; },
  });
  projects.set(1, { id: 1, pasted_text: "idea", screenplay_only: false, backfill: { plot: [{}], characterArc: [{}], screenplayBeats: [{ status: "pending", scenes: [{}] }, { status: "generating", generatingSince: PAST }] } });
  projects.set(2, { id: 2, pasted_text: "idea", screenplay_only: false, backfill: { plot: [{}], characterArc: [{}], characterDialogueBriefs: {}, screenplayBeats: [{ status: "approved", scenes: [{ card: {} }] }] } });
  projects.set(3, { id: 3, pasted_text: "idea", screenplay_only: true, backfill: { plot: [{}], characterArc: [{}], screenplayBeats: [{ status: "pending", scenes: [{}] }] } });
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());
const post = (url, headers = {}, body = {}) => fetch(`${base}${url}`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
const ACTIONS = ["/api/ai-movie/projects/1/repair-stuck-beats", "/api/ai-movie/projects/1/fill-missing-details", "/api/script-breakdown/7/auto-backfill"];
const nothingStarted = () => assert.deepEqual(calls, { revive: 0, briefs: 0, cards: 0, writing: 0, breakdown: 0 });

test("every explicit action refuses an anonymous request and starts nothing", async () => {
  reset();
  for (const url of ACTIONS) {
    assert.equal((await post(url, { Origin: SITE })).status, 401, url);
    assert.equal((await post(url)).status, 401, url);
  }
  nothingStarted();
});

test("every explicit action refuses a request from another site, even with a valid login cookie, and starts nothing", async () => {
  reset();
  for (const url of ACTIONS) {
    for (const origin of ["https://evil.example.test", "null", "http://localhost:5173", "https://app.example.test.evil.test"]) {
      assert.equal((await post(url, { Origin: origin, Cookie: "session_token=good" })).status, 403, `${url} from ${origin}`);
    }
    assert.equal((await post(url, { Cookie: "session_token=good" })).status, 403, `${url} with a cookie and no Origin (a bare cross-site form post)`);
  }
  nothingStarted();
});

test("these actions cannot be started with a GET (a link, an image tag, a browser pre-fetch)", async () => {
  reset();
  for (const url of ACTIONS) {
    const r = await fetch(`${base}${url}`, { headers: { Cookie: "session_token=good", Origin: SITE } });
    assert.equal(r.status, 404, url);
  }
  nothingStarted();
});

test("from the real page (trusted origin + cookie) the free repair runs and the paid actions start only what is missing", async () => {
  reset();
  const ok = { Origin: SITE, Cookie: "session_token=good" };
  const repair = await post(ACTIONS[0], ok);
  assert.equal(repair.status, 200);
  assert.deepEqual(await repair.json(), { revived: 1 });
  assert.deepEqual(calls, { revive: 1, briefs: 0, cards: 0, writing: 0, breakdown: 0 }, "repair never starts the AI");

  reset();
  const fill = await (await post(ACTIONS[1], ok)).json();
  assert.deepEqual(fill, { started: ["dialogueBriefs", "sceneCards"], nothingToDo: false });
  assert.deepEqual(calls, { revive: 0, briefs: 1, cards: 1, writing: 0, breakdown: 0 }, "screenplay writing is not restarted unless asked");

  reset();
  assert.deepEqual(await (await post("/api/ai-movie/projects/1/fill-missing-details", ok, { resumeWriting: true })).json(), { started: ["screenplayBeats", "dialogueBriefs", "sceneCards"], nothingToDo: false });
  assert.equal(calls.writing, 1);
});

test("a complete project, and a screenplay-only project, start no paid work", async () => {
  reset();
  const ok = { Origin: SITE, Cookie: "session_token=good" };
  assert.deepEqual(await (await post("/api/ai-movie/projects/2/fill-missing-details", ok)).json(), { started: [], nothingToDo: true });
  assert.deepEqual(await (await post("/api/ai-movie/projects/3/fill-missing-details", ok)).json(), { started: [], nothingToDo: true });
  nothingStarted();
  assert.equal((await post("/api/ai-movie/projects/99/fill-missing-details", ok)).status, 404);
});

test("a Bearer-token client (no Origin, no cookie) can use the actions; the breakdown action also checks project access", async () => {
  reset();
  const bearer = { Authorization: "Bearer good" };
  assert.equal((await post(ACTIONS[1], bearer)).status, 200);
  assert.equal((await post(ACTIONS[2], bearer)).status, 200);
  assert.equal(calls.breakdown, 1);
  reset();
  assert.equal((await post("/api/script-breakdown/8/auto-backfill", bearer)).status, 404);
  nothingStarted();
});

test("static check: each explicit action is registered as app.post behind a login check", () => {
  const source = fs.readFileSync(new URL("../maintenanceRoutes.js", import.meta.url), "utf8");
  const routes = [...source.matchAll(/app\.(get|post|put|patch|delete)\(\s*"([^"]+)",\s*([^,]+),/g)].map((m) => ({ method: m[1], path: m[2], guard: m[3] }));
  assert.equal(routes.length, 3);
  for (const r of routes) {
    assert.equal(r.method, "post", r.path);
    assert.match(r.guard, /^require(Role|Login)/, `${r.path} must sit behind a login check`);
  }
});

test("the real server wires the module and keeps /api/test-gemini a POST", () => {
  const server = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
  assert.match(server, /registerMaintenanceRoutes\(app, db, \{/);
  assert.match(server, /app\.post\("\/api\/test-gemini", requireRole\("admin"\)/);
  assert.doesNotMatch(server, /app\.get\("\/api\/test-gemini"/);
});
