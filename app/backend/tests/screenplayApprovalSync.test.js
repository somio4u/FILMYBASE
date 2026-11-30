// Phase 2 (P2-1, P2-2 recording, P2-6, D-22): approving the LAST beat or pressing "Approve all" must register the screenplay in production,
// record who approved and when, show failures, and never start Auto Production or any paid work. SYNTHETIC data only; no AI is called.
import test from "node:test";
import assert from "node:assert/strict";
import { createScreenplayApproval } from "../screenplayApproval.js";
import { planApproveAll } from "../aiMovieWriteAll.js";
import { FAKE, TITLE, makeDb, setupSchema, makeProject, scenesOf, cleanup, counts, stageOf, blockNetwork } from "./phase2Fixtures.js";

const db = makeDb();
const actor = { id: 7, name: "Test Director" };
let net;
function build(extra = {}) {
  const calls = { sync: 0, extract: 0, fill: 0, refresh: 0 };
  const approval = createScreenplayApproval({
    db,
    saveBackfillField: (id, key, content) => db.query("UPDATE ai_movie_projects SET backfill = jsonb_set(COALESCE(backfill,'{}'::jsonb), ARRAY[$2], $3::jsonb), updated_at = now() WHERE id = $1", [id, key, JSON.stringify(content)]),
    fillBuffer: () => { calls.fill++; }, refreshAssetsInBackground: () => { calls.refresh++; },
    extractAssets: async () => { calls.extract++; return { characters: [], properties: [], environments: [], otherAssets: [] }; },
    flattenForExtraction: () => "", getReferenceText: async () => "", syncProductionQuietly: () => { calls.sync++; },
    planApproveAll, log: { error() {} }, ...extra,
  });
  return { approval, calls };
}
test.before(async () => { await setupSchema(db); await cleanup(db); });
test.beforeEach(() => { net = blockNetwork(); });
test.afterEach(() => { net.restore(); });
test.after(async () => { await cleanup(db); await db.end(); });

test("1. approving the LAST beat registers production information, records the approver, and starts nothing paid", async () => {
  const pid = await makeProject(db, { name: "last beat", stage: {}, beats: [{ status: "approved", scenes: scenesOf(2) }, { status: "pending", scenes: scenesOf(2, "HALL") }] });
  const { approval } = build();
  const result = await approval.approveBeat(pid, 1, { actor });
  assert.equal(result.allApproved, true);
  const c = await counts(db, pid);
  assert.equal(c.scenes, 4, "the four scenes are now in production");
  assert.equal(c.versions, 1); assert.equal(c.blueprints, 1);
  assert.equal(result.productionPlanning.status, "prepared");
  const s = (await stageOf(db, pid)).screenplay;
  assert.equal(s.status, "approved");
  assert.equal(s.approvedBy.id, 7); assert.equal(s.approvedBy.name, "Test Director");
  assert.match(s.approvedAt, /^\d{4}-\d\d-\d\dT/); assert.ok(s.contentIdentity, "content identity recorded");
  assert.equal(c.generations, 0, "no paid media row"); assert.equal(c.shots, 0, "approval does not cut shots");
  // Phase 2.5: approval leaves only the first-step GUIDANCE in the job record (so Express users still see what to do next). It never starts anything:
  // the job is not running and has not reached the shots or finish phases.
  const job = (await db.query("SELECT auto_production_job FROM ai_movie_projects WHERE id = $1", [pid])).rows[0].auto_production_job;
  assert.ok(job === null || (job.phase === "prepare" && job.status !== "running" && job.next === "create_shots"), "Auto Production not started: " + JSON.stringify(job));
  assert.deepEqual(net.calls, [], "no network call");
});

test("2. 'Approve all' registers production information the same way", async () => {
  const pid = await makeProject(db, { name: "approve all", stage: {}, beats: [{ status: "pending", scenes: scenesOf(2) }, { status: "pending", scenes: scenesOf(1, "YARD") }] });
  const { approval } = build();
  const result = await approval.approveWhole(pid, { actor });
  assert.equal(result.allApproved, true);
  const c = await counts(db, pid);
  assert.equal(c.scenes, 3); assert.equal(c.versions, 1); assert.equal(c.blueprints, 1);
  assert.equal(result.productionPlanning.status, "prepared");
  assert.equal((await stageOf(db, pid)).screenplay.approvedBy.id, 7);
  assert.equal(c.generations, 0);
});

test("preserved behaviour: a beat approved automatically by 'write the whole screenplay', or a beat that is not the last, registers nothing", async () => {
  const pid = await makeProject(db, { name: "not last", stage: {}, beats: [{ status: "pending", scenes: scenesOf(1) }, { status: "pending", scenes: scenesOf(1) }] });
  const { approval, calls } = build();
  await approval.approveBeat(pid, 0, { actor });
  await approval.approveBeat(pid, 1, { auto: true });
  const c = await counts(db, pid);
  assert.equal(c.scenes, 0); assert.equal(c.versions, 0);
  assert.equal(calls.fill, 1, "the normal buffer top-up still happens for a manual non-last approval");
  assert.deepEqual((await stageOf(db, pid)), {}, "no stage approval was written");
});

test("6. approval stays successful when production preparation fails, the failure is visible, sanitised and recorded", async () => {
  const pid = await makeProject(db, { name: "fails", stage: {}, beats: [{ status: "pending", scenes: scenesOf(1) }] });
  const { approval } = build({ prepareDeps: { onScreenplayApproved: async () => { throw new Error(`db down at ${FAKE.dsn2} token=${FAKE.key}`); } } });
  const result = await approval.approveWhole(pid, { actor });
  assert.equal(result.allApproved, true, "the approval itself succeeded");
  assert.equal((await stageOf(db, pid)).screenplay.status, "approved");
  assert.equal(result.productionPlanning.status, "failed");
  const text = JSON.stringify(result.productionPlanning);
  assert.doesNotMatch(text, /topsecret|postgres:\/\/|AIzaSy/, "no credential or connection string is exposed");
  const events = (await db.query("SELECT action, detail FROM production_audit_events WHERE project_id = $1 AND action = 'production_planning_failed'", [pid])).rows;
  assert.equal(events.length, 1);
  assert.doesNotMatch(JSON.stringify(events[0].detail), /topsecret|postgres:\/\/|AIzaSy/, "the stored diagnostic is sanitised too");
  assert.equal((await counts(db, pid)).scenes, 0);
});
