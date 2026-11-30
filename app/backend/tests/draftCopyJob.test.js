// Phase 2 (P2-4): a copied AI Movie draft must not inherit the original's Auto Production job, must not present copied approvals as new human
// approvals, must not copy production rows or media, and must leave the original untouched. REAL Postgres, SYNTHETIC data.
import test from "node:test";
import assert from "node:assert/strict";
import { branchDraft, ensureDraftFor } from "../drafts.js";
import { approvalEntry } from "../stageApprovals.js";
import { getPreparationStatus, prepareProduction } from "../productionPreparation.js";
import { makeDb, setupSchema, makeProject, cleanup, counts, productionSnapshot } from "./phase2Fixtures.js";

const db = makeDb();
test.before(async () => {
  await setupSchema(db);
  await db.query(`CREATE TABLE IF NOT EXISTS ai_movie_reference_files (id SERIAL PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES ai_movie_projects(id) ON DELETE CASCADE, category TEXT NOT NULL DEFAULT 'other', label TEXT, content TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await cleanup(db);
});
test.after(async () => { await cleanup(db); await db.end(); });
const rowOf = async (id) => (await db.query("SELECT * FROM ai_movie_projects WHERE id = $1", [id])).rows[0];

async function approvedOriginalWithJob() {
  const stage = { screenplay: { ...approvalEntry({ user: { id: 9, name: "Original Approver" }, now: new Date("2026-03-01T10:00:00Z") }) } };
  const pid = await makeProject(db, { name: "original", stage, job: { phase: "shots", status: "waiting_for_you", next: "approve_shots", message: "The shot division is ready — 67 shots to check.", updatedAt: "2026-03-02T00:00:00Z" } });
  await prepareProduction(db, pid, { actorUserId: 1 });
  const asset = (await db.query("INSERT INTO production_assets (project_id, kind, code, name, name_key) VALUES ($1,'character','CHAR001','Asha','asha') RETURNING id", [pid])).rows[0].id;
  await db.query("INSERT INTO production_generations (project_id, kind, asset_id, version, prompt, status, review, cost_usd) VALUES ($1,'character',$2,1,'p','ready','approved',0.04)", [pid, asset]);
  return pid;
}

test("6. a draft copy does not inherit the misleading Auto Production job; 7. the original is unchanged", async () => {
  const pid = await approvedOriginalWithJob();
  const d1 = await ensureDraftFor(db, "ai_movie", pid);
  const originalBefore = JSON.stringify(await rowOf(pid));
  const productionBefore = await productionSnapshot(db, pid);
  const d2 = await branchDraft(db, d1.id, { actorUserId: 1 });
  const copy = await rowOf(d2.project_ref);
  assert.notEqual(copy.id, pid);
  assert.equal(copy.auto_production_job, null, "no inherited job (it said '67 shots to check' for a project with no shots)");
  assert.equal(JSON.stringify(await rowOf(pid)), originalBefore, "the original project row is exactly as it was");
  assert.equal(await productionSnapshot(db, pid), productionBefore, "the original's production data is exactly as it was");
});

test("copied approvals are marked as inherited (original approver kept as history), not shown as new approval events", async () => {
  const pid = await approvedOriginalWithJob();
  const d2 = await branchDraft(db, (await ensureDraftFor(db, "ai_movie", pid)).id, { actorUserId: 1 });
  const s = (await rowOf(d2.project_ref)).stage_status.screenplay;
  assert.equal(s.status, "approved");
  assert.equal(s.inherited, true); assert.equal(s.inheritedFrom.projectId, pid); assert.ok(s.inheritedAt);
  assert.equal(s.approvedBy.id, 9, "the ORIGINAL approver is preserved, never replaced by whoever made the copy");
  assert.equal(s.approvedAt, "2026-03-01T10:00:00.000Z");
});

test("the copy gets no production rows or media automatically; it is offered the explicit Prepare action, which works and touches nothing of the original", async () => {
  const pid = await approvedOriginalWithJob();
  const d2 = await branchDraft(db, (await ensureDraftFor(db, "ai_movie", pid)).id, { actorUserId: 1 });
  const cid = d2.project_ref;
  const c = await counts(db, cid);
  assert.equal(c.scenes, 0); assert.equal(c.generations, 0); assert.equal(c.assets, 0, "approved media and assets are not copied");
  const st = await getPreparationStatus(db, cid);
  assert.equal(st.action, "prepare"); assert.equal(st.canPrepare, true, "an inherited approval of unchanged content is accepted");
  const original = await productionSnapshot(db, pid);
  assert.equal((await prepareProduction(db, cid, { actorUserId: 1 })).status, "prepared");
  assert.equal((await counts(db, cid)).scenes, 3);
  assert.equal(await productionSnapshot(db, pid), original, "preparing the copy never touched the original's production data");
});
