// Phase 2.5 (Task 6): approval confirmation is audited (ids and kinds only, never screenplay text), legacy stage placeholders survive the first write
// into an empty stage record, and an automatic worker can never press Confirm. REAL Postgres, SYNTHETIC data.
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { confirmScreenplayApproval, registerPreparationRoutes } from "../productionPreparation.js";
import { createInternalCalls } from "../internalCalls.js";
import { createScreenplayApproval } from "../screenplayApproval.js";
import { planApproveAll } from "../aiMovieWriteAll.js";
import { describeStageApprovals } from "../stageApprovals.js";
import { TITLE, makeDb, setupSchema, scenesOf, cleanup, stageOf } from "./phase2Fixtures.js";

const db = makeDb();
const internal = createInternalCalls({ secret: "z".repeat(64) });
let server, base;
const requireRole = () => (req, res, next) => { const role = req.headers["x-test-role"]; if (!role) return res.status(401).json({ error: "log in" }); req.user = { id: 5, name: "Route Director", role }; next(); };
const makeLegacy = async (name, extra = {}) => (await db.query(
  "INSERT INTO ai_movie_projects (title, pasted_text, backfill, stage_status) VALUES ($1,'x',$2,'{}') RETURNING id",
  [`${TITLE} ${name}`, JSON.stringify({ story: { title: { en: "Synthetic" } }, synopsis: { en: "Synthetic." }, plot: [{ title: { en: "B" } }], screenplayBeats: [{ status: "approved", scenes: scenesOf(2) }], ...extra })])).rows[0].id;
test.before(async () => {
  await setupSchema(db); await cleanup(db);
  const app = express(); app.use(express.json());
  app.use((req, res, next) => { req.internalCall = internal.verify(req); next(); });
  registerPreparationRoutes(app, db, requireRole);
  await new Promise((r) => { server = app.listen(0, "127.0.0.1", r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { server.close(); await cleanup(db); await db.end(); });
const events = async (pid, action) => (await db.query("SELECT actor_user_id, detail FROM production_audit_events WHERE project_id = $1 AND action = $2 ORDER BY id", [pid, action])).rows;

test("14. confirming an approval is audited (who, what it was before, how) and carries no screenplay text; a repeat is not audited again", async () => {
  const pid = await makeLegacy("confirm audit");
  const first = await confirmScreenplayApproval(db, pid, { user: { id: 5, name: "Route Director" } });
  assert.equal(first.changed, true);
  const [ev] = await events(pid, "screenplay_approval_confirmed");
  assert.equal(ev.actor_user_id, 5); assert.equal(ev.detail.previousState, "inferred"); assert.equal(ev.detail.via, "confirmation");
  assert.doesNotMatch(JSON.stringify(ev.detail), /Synthetic|INT\. ROOM|Route Director/, "ids and kinds only: no text, no names");
  assert.equal((await confirmScreenplayApproval(db, pid, { user: { id: 6, name: "Other" } })).changed, false);
  assert.equal((await events(pid, "screenplay_approval_confirmed")).length, 1, "only a real change is audited");
});

test("6. recording an approval in a previously EMPTY stage record keeps the other stages looking approved, as inferred placeholders (confirm and approve paths)", async () => {
  const viaConfirm = await makeLegacy("placeholders confirm");
  await confirmScreenplayApproval(db, viaConfirm, { user: { id: 5, name: "A" } });
  const row = (await db.query("SELECT stage_status, backfill FROM ai_movie_projects WHERE id = $1", [viaConfirm])).rows[0];
  assert.deepEqual(Object.keys(row.stage_status).sort(), ["plot", "screenplay", "story", "synopsis"]);
  const d = describeStageApprovals(row);
  for (const k of ["story", "synopsis", "plot"]) { assert.equal(d.stageStatus[k].status, "approved", `${k} still looks approved`); assert.equal(d.stageApprovals[k].state, "inferred", `${k} is not a real approval`); }
  assert.equal(d.stageApprovals.screenplay.state, "recorded");

  const viaApprove = await makeLegacy("placeholders approve", { screenplayBeats: [{ status: "pending", scenes: scenesOf(2) }] });
  const approval = createScreenplayApproval({
    db, saveBackfillField: (id, key, content) => db.query("UPDATE ai_movie_projects SET backfill = jsonb_set(COALESCE(backfill,'{}'::jsonb), ARRAY[$2], $3::jsonb) WHERE id = $1", [id, key, JSON.stringify(content)]),
    fillBuffer() {}, refreshAssetsInBackground() {}, extractAssets: async () => ({ characters: [], properties: [], environments: [], otherAssets: [] }), flattenForExtraction: () => "", getReferenceText: async () => "", syncProductionQuietly() {}, planApproveAll, log: { error() {} },
  });
  await approval.approveWhole(viaApprove, { actor: { id: 5, name: "A" } });
  const ss = await stageOf(db, viaApprove);
  assert.deepEqual(Object.keys(ss).sort(), ["plot", "screenplay", "story", "synopsis"], "the approve-all path preserves them too (one atomic statement)");
  assert.equal(ss.story.via, "legacy_inferred");
  // a record that is NOT empty gets no placeholders added
  const normal = await makeLegacy("no placeholders");
  await db.query("UPDATE ai_movie_projects SET stage_status = $2 WHERE id = $1", [normal, JSON.stringify({ story: { status: "approved", feedback: null } })]);
  await db.query("UPDATE ai_movie_projects SET backfill = jsonb_set(backfill, '{screenplayBeats,0,status}', '\"pending\"') WHERE id = $1", [normal]);
  await approval.approveWhole(normal, { actor: { id: 5, name: "A" } });
  assert.deepEqual(Object.keys(await stageOf(db, normal)).sort(), ["screenplay", "story"]);
});

test("9/10. an automatic worker can never press Confirm; a forged header does not make a request an agent's, and the real secret is refused for confirmation", async () => {
  const pid = await makeLegacy("agent cannot confirm");
  const post = async (headers) => { const r = await fetch(`${base}/api/production/${pid}/confirm-approval`, { method: "POST", headers: { "x-test-role": "admin", ...headers } }); return r.status; };
  assert.equal(await post(internal.headers("draft_agent")), 403, "a genuine internal worker may not confirm an approval");
  assert.equal(await post(internal.headers("auto_production")), 403);
  assert.deepEqual((await stageOf(db, pid)), {}, "nothing was recorded");
  assert.equal(await post({ "X-Initiated-By": "draft_agent" }), 200, "a forged label is just a person pressing the button (and is recorded as that person)");
  assert.equal((await stageOf(db, pid)).screenplay.via, "confirmation");
  assert.equal((await stageOf(db, pid)).screenplay.approvedBy.id, 5);
});
