// Phase 2 (P2-2, P2-3, P2-5, P2-6): explicit, idempotent, free production preparation; read-only status; truthful job messages;
// visible failures with a safe retry. REAL Postgres, SYNTHETIC data, no AI, no network.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import express from "express";
import { approvalEntry, screenplayContentIdentity } from "../stageApprovals.js";
import { confirmScreenplayApproval, describeAutoProductionJob, getPreparationStatus, prepareProduction, registerPreparationRoutes, sanitizeError } from "../productionPreparation.js";
import { matchWriterRoute } from "../writerAccess.js";
import { FAKE, TITLE, makeDb, setupSchema, makeProject, scenesOf, cleanup, counts, productionSnapshot, stageOf, blockNetwork } from "./phase2Fixtures.js";

const db = makeDb();
let server, base, net;
const SITE = "https://app.example.test";
// a stand-in for the real role gate: no user -> 401, not admin -> 403
const requireRole = () => (req, res, next) => {
  const role = req.headers["x-test-role"];
  if (!role) return res.status(401).json({ error: "Please log in." });
  req.user = { id: 5, name: "Route Director", role };
  if (role !== "admin") return res.status(403).json({ error: "You don't have permission to do that." });
  next();
};
const http = async (method, url, role = "admin", origin = null) => {
  const r = await fetch(`${base}${url}`, { method, headers: { "Content-Type": "application/json", ...(role ? { "x-test-role": role } : {}), ...(origin ? { Origin: origin } : {}) } });
  return { status: r.status, json: await r.json().catch(() => null) };
};
test.before(async () => {
  await setupSchema(db); await cleanup(db);
  const app = express(); app.use(express.json());
  registerPreparationRoutes(app, db, requireRole, { allowedOrigin: SITE });
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.beforeEach(() => { net = blockNetwork(); });
test.afterEach(() => { net.restore(); });
test.after(async () => { server.close(); await cleanup(db); await db.end(); });

// the tests call the routes with the real fetch; function-level calls run with the network blocked
const withNetwork = async (fn) => { net.restore(); try { return await fn(); } finally { net = blockNetwork(); } };
const route = (...a) => withNetwork(() => http(...a));

test("8. missing production data can be prepared explicitly; 9. repeating changes nothing", async () => {
  const pid = await makeProject(db, { name: "prepare" });
  assert.equal((await counts(db, pid)).scenes, 0);
  const first = await prepareProduction(db, pid, { actorUserId: 1 });
  assert.equal(first.status, "prepared");
  const c1 = await counts(db, pid);
  assert.equal(c1.scenes, 3); assert.equal(c1.versions, 1); assert.equal(c1.blueprints, 1); assert.equal(c1.generations, 0); assert.equal(c1.shots, 0);
  const snap = await productionSnapshot(db, pid);
  const again = await prepareProduction(db, pid, { actorUserId: 1 });
  assert.equal(again.status, "already_prepared");
  assert.equal(await productionSnapshot(db, pid), snap, "a repeat changes no production row at all (not even an audit row)");
  assert.deepEqual(net.calls, []);
});

test("10. concurrent preparation requests never create duplicates", async () => {
  const pid = await makeProject(db, { name: "concurrent", beats: [{ status: "approved", scenes: scenesOf(5) }] });
  const results = await Promise.all([1, 2, 3, 4].map(() => prepareProduction(db, pid, { actorUserId: 1 })));
  assert.equal(results.filter((r) => r.status === "prepared").length, 1, "exactly one request did the work");
  assert.ok(results.every((r) => ["prepared", "already_prepared"].includes(r.status)), results.map((r) => r.status).join());
  const c = await counts(db, pid);
  assert.equal(c.scenes, 5); assert.equal(c.versions, 1); assert.equal(c.blueprints, 1);
  assert.equal((await db.query("SELECT count(DISTINCT source_key)::int AS n FROM production_scenes WHERE project_id = $1", [pid])).rows[0].n, 5);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND classid = 7117")).rows[0].n, 0, "no preparation lock is left on any pooled connection");
});

test("3. an INFERRED approval does not satisfy the guard; 4. an explicit confirmation records the authenticated approver", async () => {
  const pid = await makeProject(db, { name: "legacy", stage: {} });
  const status = await getPreparationStatus(db, pid);
  assert.equal(status.approval.state, "inferred"); assert.equal(status.canPrepare, false); assert.equal(status.action, "confirm_approval");
  const refused = await prepareProduction(db, pid, { actorUserId: 1 });
  assert.equal(refused.status, "blocked"); assert.match(refused.message, /confirm|approved/i);
  assert.equal((await counts(db, pid)).scenes, 0);
  const viaRoute = await route("POST", `/api/production/${pid}/prepare`);
  assert.equal(viaRoute.status, 409); assert.equal(viaRoute.json.status, "blocked");

  const before = (await db.query("SELECT backfill FROM ai_movie_projects WHERE id = $1", [pid])).rows[0].backfill;
  const done = await route("POST", `/api/production/${pid}/confirm-approval`);
  assert.equal(done.status, 200);
  const s = (await stageOf(db, pid)).screenplay;
  assert.equal(s.status, "approved"); assert.equal(s.approvedBy.id, 5); assert.equal(s.approvedBy.name, "Route Director");
  assert.match(s.approvedAt, /^\d{4}-/); assert.equal(s.via, "confirmation"); assert.ok(s.contentIdentity);
  assert.deepEqual((await db.query("SELECT backfill FROM ai_movie_projects WHERE id = $1", [pid])).rows[0].backfill, before, "the screenplay itself is untouched");
  assert.equal((await getPreparationStatus(db, pid)).canPrepare, true);
  assert.equal((await prepareProduction(db, pid, { actorUserId: 1 })).status, "prepared");
});

test("confirmation: not allowed for a pending screenplay; never overwrites an existing recorded approver; refreshes a stale one", async () => {
  const pending = await makeProject(db, { name: "pending", stage: { screenplay: { status: "pending", feedback: null } } });
  assert.equal((await route("POST", `/api/production/${pending}/confirm-approval`)).status, 409);
  assert.equal((await stageOf(db, pending)).screenplay.status, "pending");

  const rec = await makeProject(db, { name: "recorded", stage: {} });
  await confirmScreenplayApproval(db, rec, { user: { id: 11, name: "First" } });
  const again = await confirmScreenplayApproval(db, rec, { user: { id: 12, name: "Second" } });
  assert.equal(again.changed, false);
  assert.equal((await stageOf(db, rec)).screenplay.approvedBy.id, 11, "the original approver is kept");

  await db.query("UPDATE ai_movie_projects SET backfill = jsonb_set(backfill, '{screenplayBeats,0,scenes,0,action,en}', '\"Changed after approval.\"') WHERE id = $1", [rec]);
  const st = await getPreparationStatus(db, rec);
  assert.equal(st.approval.state, "stale"); assert.equal(st.canPrepare, false);
  const refreshed = await confirmScreenplayApproval(db, rec, { user: { id: 12, name: "Second" } });
  assert.equal(refreshed.changed, true);
  const s = (await stageOf(db, rec)).screenplay;
  assert.equal(s.approvedBy.id, 12); assert.equal(s.previous.approvedBy.id, 11, "the earlier approval is kept as history");
  assert.equal((await getPreparationStatus(db, rec)).approval.state, "recorded");
});

test("12. status requests (GET) modify nothing", async () => {
  const fresh = await makeProject(db, { name: "get fresh" });
  const prepared = await makeProject(db, { name: "get prepared" });
  await prepareProduction(db, prepared, { actorUserId: 1 });
  for (const pid of [fresh, prepared]) {
    const before = await productionSnapshot(db, pid);
    const stageBefore = JSON.stringify(await stageOf(db, pid));
    await getPreparationStatus(db, pid);
    const r = await route("GET", `/api/production/${pid}/preparation`);
    assert.equal(r.status, 200);
    assert.equal(await productionSnapshot(db, pid), before);
    assert.equal(JSON.stringify(await stageOf(db, pid)), stageBefore);
  }
  assert.equal((await counts(db, fresh)).scenes, 0, "opening the page did not silently prepare production");
  assert.equal((await route("GET", `/api/production/${fresh}/preparation`)).json.action, "prepare", "it offers the Prepare action instead");
});

test("11. unauthorised preparation is rejected and does nothing", async () => {
  const pid = await makeProject(db, { name: "auth" });
  assert.equal((await route("POST", `/api/production/${pid}/prepare`, null)).status, 401);
  assert.equal((await route("POST", `/api/production/${pid}/prepare`, "writer")).status, 403);
  assert.equal((await route("POST", `/api/production/${pid}/confirm-approval`, "writer")).status, 403);
  assert.equal((await route("GET", `/api/production/${pid}/preparation`, null)).status, 401);
  assert.equal((await counts(db, pid)).scenes, 0);
  assert.equal((await route("POST", `/api/production/99999999/prepare`)).status, 404);
  assert.equal((await route("POST", `/api/production/abc/prepare`)).status, 400);
  assert.equal((await route("POST", `/api/production/${pid}/prepare`)).status, 200);
});

test("11b. restricted writer logins can never reach the new routes (the real writer gate has no rule for them)", () => {
  for (const [method, path] of [["POST", "/api/production/5/prepare"], ["POST", "/api/production/5/confirm-approval"], ["GET", "/api/production/5/preparation"]]) {
    assert.equal(matchWriterRoute(method, path), null, `${method} ${path} must not match any writer rule`);
  }
});

test("5. cross-site POSTs are refused (CSRF); same-site and non-browser requests still work; reading is unaffected", async () => {
  const pid = await makeProject(db, { name: "csrf", stage: {} });
  const evil = "https://evil.example.test";
  const before = JSON.stringify(await stageOf(db, pid));
  assert.equal((await route("POST", `/api/production/${pid}/confirm-approval`, "admin", evil)).status, 403);
  assert.equal((await route("POST", `/api/production/${pid}/prepare`, "admin", evil)).status, 403);
  assert.equal((await route("POST", `/api/production/${pid}/confirm-approval`, "admin", "null")).status, 403, "an opaque ('null') origin is refused too");
  assert.equal(JSON.stringify(await stageOf(db, pid)), before, "the forged request changed nothing");
  assert.equal((await counts(db, pid)).scenes, 0);
  assert.equal((await route("GET", `/api/production/${pid}/preparation`, "admin", evil)).status, 200, "reading is protected by the browser's CORS rules, not here");
  assert.equal((await route("POST", `/api/production/${pid}/confirm-approval`, "admin", SITE)).status, 200, "the real site works");
  assert.equal((await route("POST", `/api/production/${pid}/prepare`, "admin", null)).status, 200, "no Origin header (not a web page) works");
});

test("4b. Confirm waits for a concurrent writer and then sees its record: the first approver is kept (deterministic)", async () => {
  const pid = await makeProject(db, { name: "confirm race", stage: {} });
  const identity = screenplayContentIdentity((await db.query("SELECT backfill FROM ai_movie_projects WHERE id = $1", [pid])).rows[0].backfill);
  const holder = await db.connect(); // another request that is in the middle of writing this project
  await holder.query("BEGIN");
  await holder.query("SELECT 1 FROM ai_movie_projects WHERE id = $1 FOR UPDATE", [pid]);
  let finished = false;
  const second = confirmScreenplayApproval(db, pid, { user: { id: 2, name: "Second" } }).then((r) => { finished = true; return r; });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(finished, false, "Confirm must wait while another transaction holds the project row");
  await holder.query("UPDATE ai_movie_projects SET stage_status = $1 WHERE id = $2", [JSON.stringify({ screenplay: approvalEntry({ user: { id: 1, name: "First" }, contentIdentity: identity }) }), pid]);
  await holder.query("COMMIT"); holder.release();
  const result = await second;
  assert.equal(result.changed, false, "the second confirmation changed nothing");
  assert.equal((await stageOf(db, pid)).screenplay.approvedBy.id, 1, "the first approver is kept");
});

test("13. existing approved assets and generated media are never touched", async () => {
  const pid = await makeProject(db, { name: "assets" });
  await prepareProduction(db, pid, { actorUserId: 1 });
  const asset = (await db.query("INSERT INTO production_assets (project_id, kind, code, name, name_key) VALUES ($1,'character','CHAR001','Bikram','bikram') RETURNING id", [pid])).rows[0].id;
  await db.query("INSERT INTO production_generations (project_id, kind, asset_id, version, prompt, status, review, cost_usd) VALUES ($1,'character',$2,1,'p','ready','approved',0.04)", [pid, asset]);
  // make production PARTIAL (scenes intact, version + blueprint rows gone) so the repair path really runs
  await db.query("DELETE FROM production_blueprints WHERE project_id = $1", [pid]);
  await db.query("DELETE FROM production_screenplay_versions WHERE project_id = $1", [pid]);
  const keep = async () => JSON.stringify([(await db.query("SELECT * FROM production_assets WHERE project_id = $1 ORDER BY id", [pid])).rows, (await db.query("SELECT * FROM production_generations WHERE project_id = $1 ORDER BY id", [pid])).rows, (await db.query("SELECT * FROM production_scenes WHERE project_id = $1 ORDER BY id", [pid])).rows.map((r) => [r.id, r.source_key, r.content_hash, r.revision])]);
  const before = await keep();
  const r = await prepareProduction(db, pid, { actorUserId: 1 });
  assert.equal(r.status, "repaired_partial");
  assert.equal(await keep(), before, "assets, approved media and scenes are byte-for-byte the same");
  const c = await counts(db, pid); assert.equal(c.versions, 1); assert.equal(c.blueprints, 1);
});

test("14. conflicting production data is reported safely and nothing is changed", async () => {
  const pid = await makeProject(db, { name: "conflict", beats: [{ status: "approved", scenes: scenesOf(3) }] });
  await prepareProduction(db, pid, { actorUserId: 1 });
  // the screenplay changes after production was prepared: one scene edited, one scene added (production lacks it: 'missing')
  await db.query("UPDATE ai_movie_projects SET backfill = jsonb_set(jsonb_set(backfill, '{screenplayBeats,0,scenes,0,content,0,text,en}', '\"A different action.\"'), '{screenplayBeats,0,scenes,3}', $2::jsonb) WHERE id = $1",
    [pid, JSON.stringify({ sceneHeading: { en: "INT. NEW - DAY", hi: "INT. NEW - DAY" }, action: { en: "New.", hi: "New." } })]);
  await db.query("UPDATE ai_movie_projects SET stage_status = jsonb_set(stage_status, '{screenplay}', '{\"status\":\"approved\",\"feedback\":null}') WHERE id = $1", [pid]); // legacy-style record: not stale
  const snap = await productionSnapshot(db, pid);
  const r = await prepareProduction(db, pid, { actorUserId: 1 });
  assert.equal(r.status, "conflict");
  assert.equal(r.conflict.changed, 1); assert.equal(r.conflict.missing, 1); assert.equal(r.conflict.extra, 0);
  assert.doesNotMatch(JSON.stringify(r), /A different action|INT\. NEW/, "no screenplay text in the report");
  const after = await productionSnapshot(db, pid);
  const strip = (s) => s.split("|production_audit_events|")[0];
  assert.equal(strip(after), strip(snap), "no scene, shot, asset or version was touched");
  const st = await getPreparationStatus(db, pid);
  assert.equal(st.readiness, "conflict"); assert.equal(st.action, "review_conflict"); assert.equal(st.planning.status, "needs_review");
  // a missing production scene (partial data) is a conflict too
  const p2 = await makeProject(db, { name: "partial" });
  await prepareProduction(db, p2, { actorUserId: 1 });
  await db.query("DELETE FROM production_scenes WHERE id = (SELECT min(id) FROM production_scenes WHERE project_id = $1)", [p2]);
  const r2 = await prepareProduction(db, p2, { actorUserId: 1 });
  assert.equal(r2.status, "conflict"); assert.equal(r2.conflict.missing, 1);
  assert.equal((await counts(db, p2)).scenes, 2, "not silently refilled");
});

test("15. failures are visible and sanitised; 16. retry is safe", async () => {
  const pid = await makeProject(db, { name: "failure" });
  const bad = { onScreenplayApproved: async () => { throw new Error(`connect failed: ${FAKE.dsn} Bearer abc.def.ghi password=hunter2`); } };
  const r = await prepareProduction(db, pid, { actorUserId: 1, deps: bad });
  assert.equal(r.status, "failed");
  assert.doesNotMatch(JSON.stringify(r), /hunter2|postgres:\/\/|abc\.def/);
  const st = await getPreparationStatus(db, pid);
  assert.equal(st.planning.status, "failed"); assert.match(st.planning.message, /./); assert.equal(st.action, "retry"); assert.equal(st.canPrepare, true);
  const viaRoute = await route("GET", `/api/production/${pid}/preparation`);
  assert.equal(viaRoute.json.planning.status, "failed");
  assert.doesNotMatch(JSON.stringify(viaRoute.json), /hunter2|postgres:\/\//);
  assert.equal((await counts(db, pid)).scenes, 0);
  const retry = await prepareProduction(db, pid, { actorUserId: 1 });
  assert.equal(retry.status, "prepared");
  assert.equal((await getPreparationStatus(db, pid)).planning.status, "ok");
  const retry2 = await prepareProduction(db, pid, { actorUserId: 1 });
  assert.equal(retry2.status, "already_prepared");
  const c = await counts(db, pid); assert.equal(c.scenes, 3); assert.equal(c.versions, 1); assert.equal(c.blueprints, 1);
});

test("error sanitising removes credentials, tokens, connection strings, keys and long raw responses", () => {
  const dirty = `x ${FAKE.dsn} y Bearer abcdef123456 z ${FAKE.key} k ${FAKE.skKey} api_key=SECRET1 secret: SECRET2 ` + "R".repeat(2000);
  const clean = sanitizeError(new Error(dirty));
  assert.doesNotMatch(clean, /postgres:\/\/|abcdef123456|AIzaSy|sk-abc|SECRET1|SECRET2/);
  assert.ok(clean.length <= 300);
  assert.equal(sanitizeError(null), "Something went wrong.");
});

test("5. a stale job message never describes production that does not exist; 'historical' text is preserved", () => {
  const job = { phase: "shots", status: "waiting_for_you", next: "approve_shots", message: "The shot division is ready — 67 shots to check. Review them.", updatedAt: "2026-05-01T00:00:00Z" };
  const stale = describeAutoProductionJob(job, { scenes: 0, shots: 0 });
  assert.equal(stale.stale, true);
  assert.doesNotMatch(stale.message, /67/); assert.match(stale.message, /no shots|nothing|earlier/i);
  assert.equal(stale.historicalMessage, job.message, "the old text is kept, labelled historical");
  assert.equal(stale.status, "waiting_for_you", "the rest of the job is preserved");
  const current = describeAutoProductionJob(job, { scenes: 12, shots: 67 });
  assert.equal(current.stale, false); assert.equal(current.message, job.message);
  assert.equal(describeAutoProductionJob(null, { scenes: 0, shots: 0 }), null);
  assert.equal(describeAutoProductionJob({ ...job, status: "running" }, { scenes: 0, shots: 0 }).stale, false, "a run that is actually in progress is never called stale");
  for (const status of ["failed", "needs_attention", "cancelled"]) {
    const kept = describeAutoProductionJob({ phase: "shots", status, message: "Adu could not read the screenplay into production: reason X" }, { scenes: 0, shots: 0 });
    assert.equal(kept.stale, false, `${status}: an error/cancel message is history that explains what happened, never rewritten`);
    assert.match(kept.message, /reason X/);
  }
  assert.equal(describeAutoProductionJob({ phase: "prepare", status: "done", message: "Done" }, { scenes: 0, shots: 0 }).stale, true, "a finished job with no scenes is stale");
});

test("5b. the job route's live counters come from the real production rows", async () => {
  const pid = await makeProject(db, { name: "job live", job: { phase: "shots", status: "waiting_for_you", message: "The shot division is ready — 67 shots to check.", next: "approve_shots" } });
  const r = await route("GET", `/api/production/${pid}/preparation`);
  assert.equal(r.json.job.stale, true);
  assert.doesNotMatch(r.json.job.message, /67/);
  assert.deepEqual(r.json.production.shots, 0);
});

test("17. nothing in the new code can reach a paid provider", () => {
  for (const file of ["../productionPreparation.js", "../stageApprovals.js", "../screenplayApproval.js"]) {
    const src = fs.readFileSync(new URL(file, import.meta.url), "utf8");
    const imports = [...src.matchAll(/^import .* from "(.+)";?$/gm)].map((m) => m[1]);
    for (const bad of ["./providers.js", "./generations.js", "./generationUnits.js", "@google/genai", "./modelRouting.js", "./pipelineRoutes.js", "./autoProduction.js"]) {
      assert.ok(!imports.includes(bad), `${file} must not import ${bad}`);
    }
    assert.doesNotMatch(src, /startAutoProduction|generateImage|generateVideo|generateSpeech/, `${file} must not start Auto Production or paid generation`);
  }
});
