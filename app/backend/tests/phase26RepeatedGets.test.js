// Phase 2.6 (R1): reading a project / the production manifest over and over changes nothing and calls no AI.
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { makeDb, setupSchema, makeProject, cleanup, productionSnapshot, stageOf, scenesOf } from "./phase2Fixtures.js";
import { registerBlueprintRoutes } from "../blueprint.js";

const db = makeDb();
let server, base, restore, outside;
const asAdmin = () => (req, res, next) => ((req.user = { id: 1, role: "admin" }), next());
const get = async (url) => { const r = await fetch(`${base}${url}`); return { status: r.status, json: await r.json() }; };
const post = async (url, body = {}) => { const r = await fetch(`${base}${url}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() }; };

test.before(async () => {
  await setupSchema(db);
  await cleanup(db);
  const app = express();
  app.use(express.json());
  registerBlueprintRoutes(app, db, asAdmin);
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  // fail on any outside call (a paid AI request) but let the test's own requests to 127.0.0.1 through
  const real = globalThis.fetch;
  outside = [];
  globalThis.fetch = (url, ...rest) => { if (String(url).startsWith(base)) return real(url, ...rest); outside.push(String(url)); throw new Error("NETWORK BLOCKED IN TEST"); };
  restore = () => { globalThis.fetch = real; };
});
test.after(async () => { restore?.(); server.close(); await cleanup(db); await db.end(); });

test("five manifest GETs on a project with no recorded version change no row anywhere, and report the version is pending", async () => {
  const pid = await makeProject(db, { name: "legacy manifest", beats: [{ status: "approved", scenes: scenesOf(3) }] });
  await db.query("SELECT 1"); // the project exists with a screenplay but nothing has been read into production
  const before = await productionSnapshot(db, pid);
  const stageBefore = JSON.stringify(await stageOf(db, pid));
  let last;
  for (let i = 0; i < 5; i += 1) last = await get(`/api/production/${pid}/manifest`);
  assert.equal(last.status, 200);
  assert.equal(last.json.screenplay_version, null);
  assert.equal(await productionSnapshot(db, pid), before, "no production row was created or changed");
  assert.equal(JSON.stringify(await stageOf(db, pid)), stageBefore, "the approval record is untouched");
  assert.deepEqual(outside, [], "no outside (AI) request was made");
});

test("the explicit POST records the version once, however many times it is pressed", async () => {
  const pid = await makeProject(db, { name: "legacy register", beats: [{ status: "approved", scenes: scenesOf(2) }] });
  const { analyzeScreenplay } = await import("../screenplayAnalysis.js");
  await analyzeScreenplay(db, pid);
  const first = await post(`/api/production/${pid}/screenplay-versions/register`);
  const second = await post(`/api/production/${pid}/screenplay-versions/register`);
  assert.equal(first.json.version, 1);
  assert.equal(first.json.changed, true);
  assert.equal(second.json.version, 1);
  assert.equal(second.json.changed, false);
});
