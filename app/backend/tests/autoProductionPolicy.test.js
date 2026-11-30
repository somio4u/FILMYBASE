// Phase 2.5 (Task 5): every screenplay-approval path registers production the same safe way and leaves the Express guidance in place;
// re-approving never resets a later-phase Auto Production job; approval never starts billable work. REAL Postgres, SYNTHETIC data.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { PREPARE_READY_MESSAGE, canStartPhase, guidanceJob } from "../autoProductionState.js";
import { createScreenplayApproval } from "../screenplayApproval.js";
import { planApproveAll } from "../aiMovieWriteAll.js";
import { runPrepare } from "../autoProduction.js";
import { makeDb, setupSchema, makeProject, scenesOf, cleanup, counts, blockNetwork } from "./phase2Fixtures.js";

const db = makeDb();
const actor = { id: 7, name: "Test Director" };
let net;
test.before(async () => { await setupSchema(db); await cleanup(db); });
test.beforeEach(() => { net = blockNetwork(); });
test.afterEach(() => net.restore());
test.after(async () => { await cleanup(db); await db.end(); });
const approval = () => createScreenplayApproval({
  db, saveBackfillField: (id, key, content) => db.query("UPDATE ai_movie_projects SET backfill = jsonb_set(COALESCE(backfill,'{}'::jsonb), ARRAY[$2], $3::jsonb) WHERE id = $1", [id, key, JSON.stringify(content)]),
  fillBuffer() {}, refreshAssetsInBackground() {}, extractAssets: async () => ({ characters: [], properties: [], environments: [], otherAssets: [] }),
  flattenForExtraction: () => "", getReferenceText: async () => "", syncProductionQuietly() {}, planApproveAll, log: { error() {} },
});
const jobOf = async (pid) => (await db.query("SELECT auto_production_job FROM ai_movie_projects WHERE id = $1", [pid])).rows[0].auto_production_job;
const NOW = Date.parse("2026-06-01T12:00:00Z");

test("canStartPhase: the old rules are kept, and re-approval (prepare) can never reset a shots or finish job", () => {
  const at = (updatedAt) => new Date(NOW - updatedAt).toISOString();
  assert.equal(canStartPhase(null, "prepare", { now: NOW }), true);
  assert.equal(canStartPhase({ phase: "prepare", status: "waiting_for_you" }, "prepare", { now: NOW }), true);
  assert.equal(canStartPhase({ phase: "prepare", status: "done" }, "prepare", { now: NOW }), false, "done stays done (old rule)");
  assert.equal(canStartPhase({ phase: "shots", status: "running", updatedAt: at(60_000) }, "shots", { now: NOW }), false, "a fresh running job is never started twice (old rule)");
  assert.equal(canStartPhase({ phase: "shots", status: "running", updatedAt: at(16 * 60_000) }, "shots", { now: NOW }), true, "a stale running job may be restarted (old rule)");
  for (const phase of ["shots", "finish"]) for (const status of ["waiting_for_you", "needs_attention", "failed", "cancelled", "running"]) {
    assert.equal(canStartPhase({ phase, status, next: "approve_shots", updatedAt: at(99 * 60_000) }, "prepare", { now: NOW }), false, `${phase}/${status}: re-approval must not reset it`);
  }
  assert.equal(canStartPhase({ phase: "shots", status: "waiting_for_you" }, "prepare", { force: true, now: NOW }), true, "an explicit 'Run again' (force) still works");
  assert.equal(canStartPhase({ phase: "shots", status: "waiting_for_you" }, "shots", { now: NOW }), true, "the explicit shots action still works");
});

test("guidanceJob: only ever writes the first-step guidance, and never over a later phase, a finished job or a running one", () => {
  const ok = guidanceJob(null, { status: "prepared" }, { now: new Date(NOW) });
  assert.deepEqual([ok.phase, ok.status, ok.next, ok.message], ["prepare", "waiting_for_you", "create_shots", PREPARE_READY_MESSAGE]);
  for (const s of ["already_prepared", "repaired_partial"]) assert.equal(guidanceJob({ phase: "prepare", status: "waiting_for_you" }, { status: s }).status, "waiting_for_you");
  for (const job of [{ phase: "shots", status: "waiting_for_you", next: "approve_shots" }, { phase: "finish", status: "done" }, { phase: "prepare", status: "done" }, { phase: "prepare", status: "running", updatedAt: new Date(NOW - 1000).toISOString() }]) {
    assert.equal(guidanceJob(job, { status: "prepared" }, { now: new Date(NOW) }), null, JSON.stringify(job));
  }
  const conflict = guidanceJob(null, { status: "conflict", message: "Production holds scenes that no longer match." });
  assert.deepEqual([conflict.status, conflict.next], ["needs_attention", "review_sync_conflict"]); assert.match(conflict.message, /no longer match/);
  assert.equal(guidanceJob(null, { status: "failed", message: "x" }).status, "needs_attention");
});

test("the legacy guidance text is unchanged (Express users see exactly what they always saw after the first step)", async () => {
  const jobs = []; await runPrepare({ projectId: 3, api: async () => ({ ok: true, status: 200, data: { analyzed: true } }), setJob: async (p) => jobs.push(p) });
  assert.equal(jobs.at(-1).message, PREPARE_READY_MESSAGE); assert.equal(jobs.at(-1).next, "create_shots");
});

test("11. approving registers production AND leaves the Express guidance, without starting any billable work", async () => {
  const pid = await makeProject(db, { name: "guidance", stage: {}, beats: [{ status: "pending", scenes: scenesOf(2) }] });
  const r = await approval().approveWhole(pid, { actor });
  assert.equal(r.productionPlanning.status, "prepared");
  const job = await jobOf(pid);
  assert.deepEqual([job.phase, job.status, job.next, job.message], ["prepare", "waiting_for_you", "create_shots", PREPARE_READY_MESSAGE]);
  const c = await counts(db, pid); assert.equal(c.generations, 0); assert.equal(c.shots, 0);
  assert.deepEqual(net.calls, [], "no provider was contacted");
});

test("11. re-approving the screenplay does not reset a later-phase job, the waiting-for-shot-approval marker, or finished history", async () => {
  for (const job of [
    { phase: "shots", status: "waiting_for_you", next: "approve_shots", message: "The shot division is ready.", updatedAt: "2026-05-01T00:00:00Z", step: 4 },
    { phase: "finish", status: "done", message: "The production plan is ready and the Timeline is created.", updatedAt: "2026-05-02T00:00:00Z" },
    { phase: "shots", status: "needs_attention", message: "The money limit was reached.", updatedAt: "2026-05-03T00:00:00Z" },
  ]) {
    const pid = await makeProject(db, { name: `reapprove ${job.phase}/${job.status}`, stage: {}, beats: [{ status: "pending", scenes: scenesOf(2) }], job });
    await approval().approveWhole(pid, { actor });
    assert.deepEqual(await jobOf(pid), job, `${job.phase}/${job.status}: the job record is exactly as it was`);
  }
});

test("12. a job from an earlier first step is refreshed (guidance stays current); a conflict at approval time is shown, not hidden", async () => {
  const stale = await makeProject(db, { name: "refresh", stage: {}, beats: [{ status: "pending", scenes: scenesOf(1) }], job: { phase: "prepare", status: "failed", message: "old failure", updatedAt: "2026-01-01T00:00:00Z" } });
  await approval().approveWhole(stale, { actor });
  assert.equal((await jobOf(stale)).status, "waiting_for_you");
  // production already holds scenes that no longer match: the approval succeeds, production is NOT touched, and the director is told
  const pid = await makeProject(db, { name: "conflict at approval", stage: {}, beats: [{ status: "pending", scenes: scenesOf(2) }] });
  await approval().approveWhole(pid, { actor });
  await db.query("UPDATE ai_movie_projects SET stage_status = '{}'::jsonb, auto_production_job = NULL, backfill = jsonb_set(backfill, '{screenplayBeats,0,scenes,0,content,1,line,en}', '\"Edited.\"') WHERE id = $1", [pid]);
  const before = await counts(db, pid);
  const r = await approval().approveWhole(pid, { actor });
  assert.equal(r.productionPlanning.status, "conflict");
  assert.deepEqual(await counts(db, pid), { ...before, audit: (await counts(db, pid)).audit });
  const job = await jobOf(pid); assert.equal(job.status, "needs_attention"); assert.equal(job.next, "review_sync_conflict");
});

test("wiring: the generic approve route registers through the guarded mechanism and no longer restarts Auto Production; startAutoProduction obeys canStartPhase", () => {
  const src = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const start = src.indexOf('app.post("/api/ai-movie/stages/:stage/approve"');
  const handler = src.slice(start, src.indexOf("\napp.", start + 10));
  assert.ok(start > 0 && handler.length > 200);
  assert.match(handler, /registerProductionAfterApproval\(/); assert.match(handler, /recordApprovalGuidance\(/);
  assert.doesNotMatch(handler, /startAutoProduction\(/, "approval never (re)starts Auto Production");
  assert.doesNotMatch(handler, /onScreenplayApproved\(/, "no direct, unguarded re-read at approval");
  assert.match(handler, /provenanceOf\(req\)/); assert.match(handler, /stageWriteSql/);
  const fn = src.slice(src.indexOf("async function startAutoProduction"), src.indexOf("async function startAutoProduction") + 900);
  assert.match(fn, /canStartPhase\(/);
});
