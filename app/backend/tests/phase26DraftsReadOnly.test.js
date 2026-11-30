// Phase 2.6 (R1): GET /api/drafts used to record Draft 1 and DELETE duplicate in-progress copies (even whole AI Movie projects) just by being
// opened. It is now read-only; recording Draft 1 is an explicit POST, and cleaning up duplicates stays the existing button.
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { makeDb, setupSchema, makeProject, cleanup, scenesOf } from "./phase2Fixtures.js";
import { cleanupDuplicateRevisions, ensureDraftFor, readDashboard, registerDraftRoutes, ensureDraftSchema } from "../drafts.js";

const db = makeDb();
let server, base;
const requireRole = () => (req, res, next) => ((req.user = { id: 1 }), next());
const call = async (method, url, body) => {
  const r = await fetch(`${base}${url}`, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const n = async (sql, params = []) => (await db.query(sql, params)).rows[0].n;

test.before(async () => {
  await setupSchema(db);
  await ensureDraftSchema(db);
  await cleanup(db);
  const app = express();
  app.use(express.json());
  registerDraftRoutes(app, db, requireRole);
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { server.close(); await cleanup(db); await db.end(); });

test("opening the dashboard of a project with no Draft 1 record records nothing and says setup is needed; the explicit POST records it once", async () => {
  const pid = await makeProject(db, { name: "drafts none" });
  const draftsBefore = await n("SELECT count(*)::int AS n FROM project_drafts WHERE module = 'ai_movie' AND project_ref = $1", [pid]);
  const groupsBefore = await n("SELECT count(*)::int AS n FROM project_draft_groups");
  for (let i = 0; i < 3; i += 1) {
    const r = await call("GET", `/api/drafts?module=ai_movie&projectRef=${pid}`);
    assert.equal(r.status, 200);
    assert.equal(r.json.needsSetup, true);
    assert.deepEqual(r.json.drafts, []);
  }
  assert.equal(await n("SELECT count(*)::int AS n FROM project_drafts WHERE module = 'ai_movie' AND project_ref = $1", [pid]), draftsBefore);
  assert.equal(await n("SELECT count(*)::int AS n FROM project_draft_groups"), groupsBefore);

  assert.equal((await call("POST", "/api/drafts/ensure", { module: "ai_movie", projectRef: pid })).status, 200);
  assert.equal((await call("POST", "/api/drafts/ensure", { module: "ai_movie", projectRef: pid })).status, 200);
  assert.equal(await n("SELECT count(*)::int AS n FROM project_drafts WHERE module = 'ai_movie' AND project_ref = $1", [pid]), 1, "once, however often it is pressed");
  const after = await call("GET", `/api/drafts?module=ai_movie&projectRef=${pid}`);
  assert.equal(after.json.needsSetup, undefined);
  assert.equal(after.json.drafts.length, 1);
  assert.equal((await call("POST", "/api/drafts/ensure", { module: "bad", projectRef: pid })).status, 400);
  assert.equal((await call("GET", "/api/drafts?module=ai_movie&projectRef=99999999")).status, 404);
});

test("opening the dashboard never cancels or deletes duplicate in-progress copies, however many times", async () => {
  const pid = await makeProject(db, { name: "drafts dup", beats: [{ status: "approved", scenes: scenesOf(2) }] });
  const one = await ensureDraftFor(db, "ai_movie", pid);
  for (const instruction of ["first", "second", "third"]) {
    await db.query("INSERT INTO draft_revision_requests (group_id, module, parent_draft_id, intent, status, instruction) VALUES ($1,'ai_movie',$2,'NEW_DRAFT','awaiting_synopsis_approval',$3)", [one.group_id, one.id, instruction]);
  }
  const snapshot = async () => JSON.stringify((await db.query("SELECT id, status FROM draft_revision_requests WHERE group_id = $1 ORDER BY id", [one.group_id])).rows) + (await n("SELECT count(*)::int AS n FROM project_drafts WHERE group_id = $1", [one.group_id]));
  const before = await snapshot();
  for (let i = 0; i < 3; i += 1) {
    assert.equal((await call("GET", `/api/drafts?module=ai_movie&projectRef=${pid}`)).status, 200);
    await readDashboard(db, "ai_movie", pid);
  }
  assert.equal(await snapshot(), before, "nothing was cancelled or deleted by reading");
  // control: the explicit tidy-up (the "Clean up duplicates" button) does act on exactly these rows, so the checks above are meaningful
  const out = await cleanupDuplicateRevisions(db, "ai_movie", pid, { keep: "newest" });
  assert.ok(out.removed.length >= 2, "the fixture really contains duplicates that the old page view would have removed");
  assert.notEqual(await snapshot(), before);
});
