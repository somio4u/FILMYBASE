// Phase 2.5 (Task 3): the legacy "re-read the screenplay into Production" route (POST /api/production/:id/blueprint/sync) must never destroy
// approved voices, prompts, shots or media, never remap an existing scene onto different content, and never run for an unapproved screenplay.
// No acknowledgement can authorise a destructive re-read: reconciling changed scenes waits for the permanent-identity phase.
// REAL Postgres, SYNTHETIC data, mock providers (none are needed), network blocked.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import express from "express";
import { guardedBlueprintSync, previewBlueprintSync, registerBlueprintSyncRoutes } from "../blueprintSyncGuard.js";
import { prepareProduction } from "../productionPreparation.js";
import { approvalEntry, screenplayContentIdentity } from "../stageApprovals.js";
import { runPrepare, runShotDivision } from "../autoProduction.js";
import { TITLE, makeDb, setupSchema, makeProject, scenesOf, cleanup, counts, productionSnapshot, stageOf, blockNetwork, prepared, addDownstream, editLine, appendScene } from "./phase2Fixtures.js";

const db = makeDb();
let server, base, net;
const requireRole = () => (req, res, next) => {
  const role = req.headers["x-test-role"];
  if (!role) return res.status(401).json({ error: "Please log in." });
  req.user = { id: 5, name: "Route Director", role };
  if (role !== "admin") return res.status(403).json({ error: "You don't have permission to do that." });
  next();
};
const route = async (method, url, body, role = "admin") => {
  net.restore();
  try {
    const r = await fetch(`${base}${url}`, { method, headers: { "Content-Type": "application/json", ...(role ? { "x-test-role": role } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: await r.json().catch(() => null) };
  } finally { net = blockNetwork(); }
};
const stripAudit = (snap) => snap.split("|production_audit_events|")[0];
const auditActions = async (pid) => (await db.query("SELECT action, detail FROM production_audit_events WHERE project_id = $1 ORDER BY id", [pid])).rows;

test.before(async () => {
  await setupSchema(db); await cleanup(db);
  const app = express(); app.use(express.json());
  registerBlueprintSyncRoutes(app, db, requireRole);
  await new Promise((r) => { server = app.listen(0, "127.0.0.1", r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.beforeEach(() => { net = blockNetwork(); });
test.afterEach(() => net.restore());
test.after(async () => { server.close(); await cleanup(db); await db.end(); });

test("3. an unapproved screenplay cannot be synchronised: pending, rejected, inferred and stale are all refused, nothing changes, and the attempt is audited", async () => {
  const cases = {
    pending: { stage: { screenplay: { status: "pending", feedback: null } } },
    rejected: { stage: { screenplay: { status: "pending", feedback: "make it shorter" } } },
    inferred: { stage: {} },
  };
  for (const [state, { stage }] of Object.entries(cases)) {
    const pid = await makeProject(db, { name: `blocked ${state}`, stage });
    const r = await route("POST", `/api/production/${pid}/blueprint/sync`, {});
    assert.equal(r.status, 409, state); assert.equal(r.json.code, "approval_required"); assert.equal(r.json.approval.state, state === "pending" || state === "rejected" ? state : "inferred");
    assert.equal((await counts(db, pid)).scenes, 0, "nothing was read into Production");
    const events = (await auditActions(pid)).filter((e) => e.action === "blueprint_sync_blocked");
    assert.equal(events.length, 1, `${state}: the blocked attempt is audited`);
    assert.equal(events[0].detail.code, "approval_required");
    assert.doesNotMatch(JSON.stringify(events[0].detail), /Synthetic action|INT\. ROOM/, "no screenplay text in the audit event");
  }
  // 4. stale: approved earlier, the screenplay changed since
  const stale = await makeProject(db, { name: "blocked stale", stage: {} });
  const identity = screenplayContentIdentity((await db.query("SELECT backfill FROM ai_movie_projects WHERE id = $1", [stale])).rows[0].backfill);
  await db.query("UPDATE ai_movie_projects SET stage_status = $2 WHERE id = $1", [stale, JSON.stringify({ screenplay: approvalEntry({ user: { id: 1, name: "A" }, contentIdentity: identity }) })]);
  await editLine(db, stale, 0, "Changed after the approval.");
  const r = await route("POST", `/api/production/${stale}/blueprint/sync`, {});
  assert.equal(r.status, 409); assert.equal(r.json.code, "approval_required"); assert.equal(r.json.approval.state, "stale");
  assert.equal((await counts(db, stale)).scenes, 0);
});

test("a recorded approval allows initial preparation and an unchanged re-read (legacy response shape kept), changing nothing when nothing changed", async () => {
  const pid = await makeProject(db, { name: "initial then unchanged" });
  const first = await route("POST", `/api/production/${pid}/blueprint/sync`, {});
  assert.equal(first.status, 200);
  assert.equal(first.json.analyzed, true); assert.equal(first.json.guarded, true); assert.equal(first.json.classification, "initial");
  assert.equal(first.json.summary.scenes, 3); assert.equal(first.json.screenplayVersion, 1); assert.ok(first.json.blueprintVersion);
  const c = await counts(db, pid); assert.equal(c.scenes, 3); assert.equal(c.versions, 1); assert.equal(c.blueprints, 1); assert.equal(c.generations, 0);
  const snap = await productionSnapshot(db, pid);
  const again = await route("POST", `/api/production/${pid}/blueprint/sync`, {});
  assert.equal(again.status, 200); assert.equal(again.json.classification, "unchanged"); assert.equal(again.json.screenplayChanged, false);
  assert.equal(stripAudit(await productionSnapshot(db, pid)), stripAudit(snap), "an unchanged re-read changes no production row");
});

test("the impact preview is read-only and describes what a re-read would do", async () => {
  const pid = await makeProject(db, { name: "preview" });
  const [s0] = await prepared(db, pid);
  const d = await addDownstream(db, pid, s0.id);
  await editLine(db, pid, 0, "A completely different line.");
  const before = await productionSnapshot(db, pid);
  const direct = await previewBlueprintSync(db, pid);
  const viaRoute = await route("GET", `/api/production/${pid}/blueprint/sync-preview`);
  assert.equal(await productionSnapshot(db, pid), before, "previewing changes nothing, not even an audit row");
  for (const p of [direct, viaRoute.json]) {
    assert.equal(p.classification, "conflict"); assert.equal(p.safe, false);
    assert.equal(p.counts.rewritten, 1); assert.equal(p.counts.unchanged, 2);
    const s = p.protectedScenes[0];
    assert.equal(s.sceneCode, s0.code); assert.equal(s.shots, 1); assert.equal(s.approvedShots, 1);
    assert.equal(s.dialogueLinesToDelete, 1); assert.equal(s.voiceGenerations, 1); assert.equal(s.approvedVoiceGenerations, 1);
    assert.equal(s.prompts, 1); assert.equal(s.shotDialogueLinks, 1);
    assert.doesNotMatch(JSON.stringify(p), /A completely different line|Synthetic/, "the preview carries codes and counts, never screenplay text");
  }
  assert.ok(d.voice);
});

test("5/6/13. changed dialogue cannot delete approved voices; prompts, shots and links stay; existing data is untouched when a conflict is found", async () => {
  const pid = await makeProject(db, { name: "voices safe" });
  const [s0] = await prepared(db, pid);
  const d = await addDownstream(db, pid, s0.id);
  await editLine(db, pid, 0, "Edited after the voice was approved.");
  const before = await productionSnapshot(db, pid);
  const r = await route("POST", `/api/production/${pid}/blueprint/sync`, {});
  assert.equal(r.status, 409); assert.equal(r.json.code, "sync_conflict"); assert.match(r.json.error, /nothing was changed/i);
  assert.equal(r.json.preview.protectedScenes[0].approvedVoiceGenerations, 1);
  const after = await productionSnapshot(db, pid);
  assert.equal(stripAudit(after), stripAudit(before), "every production row is exactly as it was");
  assert.equal((await db.query("SELECT review FROM production_generations WHERE id = $1", [d.voice])).rows[0].review, "approved", "the approved voice is still there, still approved");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM production_prompts WHERE id = $1", [d.prompt])).rows[0].n, 1, "the prompt is still there");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM production_shot_dialogue WHERE shot_id = $1 AND element_id = $2", [d.shot, d.element])).rows[0].n, 1, "the shot-dialogue link is still there");
  assert.equal((await db.query("SELECT shot_status FROM production_shots WHERE id = $1", [d.shot])).rows[0].shot_status, "approved");
  const events = (await auditActions(pid)).filter((e) => e.action === "blueprint_sync_blocked");
  assert.equal(events.length, 1); assert.equal(events[0].detail.code, "sync_conflict");
  assert.doesNotMatch(JSON.stringify(events[0].detail), /Edited after the voice/);
});

test("7. a scene replaced by a different scene at the same position is a positional-identity conflict, never a silent remap", async () => {
  const pid = await makeProject(db, { name: "positional" });
  const [s0] = await prepared(db, pid);
  await addDownstream(db, pid, s0.id);
  await db.query("UPDATE ai_movie_projects SET backfill = jsonb_set(backfill, '{screenplayBeats,0,scenes,0}', $2::jsonb) WHERE id = $1", [pid, JSON.stringify({ sceneHeading: { en: "EXT. A DIFFERENT PLACE - NIGHT", hi: "EXT. A DIFFERENT PLACE - NIGHT" }, action: { en: "A different scene entirely.", hi: "A different scene entirely." }, estimatedMinutes: 1 })]);
  const before = await productionSnapshot(db, pid);
  const preview = await route("GET", `/api/production/${pid}/blueprint/sync-preview`);
  assert.equal(preview.json.positionalConflicts.length, 1); assert.equal(preview.json.positionalConflicts[0].sceneCode, s0.code);
  const r = await route("POST", `/api/production/${pid}/blueprint/sync`, {});
  assert.equal(r.status, 409); assert.equal(r.json.code, "sync_conflict");
  assert.equal(stripAudit(await productionSnapshot(db, pid)), stripAudit(before));
  const scene = (await db.query("SELECT heading FROM production_scenes WHERE id = $1", [s0.id])).rows[0];
  assert.match(scene.heading, /ROOM 1/, "the existing scene row still describes the original scene");
});

test("acknowledging a warning does not permit a destructive re-read (no flag, field or query string can)", async () => {
  const pid = await makeProject(db, { name: "no override" });
  const [s0] = await prepared(db, pid);
  const d = await addDownstream(db, pid, s0.id);
  await editLine(db, pid, 0, "Edited.");
  for (const [url, body] of [
    [`/api/production/${pid}/blueprint/sync`, { acknowledge: true, confirm: true, force: true, override: true, destructive: true, acceptLoss: true }],
    [`/api/production/${pid}/blueprint/sync?force=1&confirm=true&acknowledge=true`, {}],
  ]) {
    const r = await route("POST", url, body);
    assert.equal(r.status, 409, url); assert.equal(r.json.code, "sync_conflict");
  }
  assert.equal((await db.query("SELECT count(*)::int AS n FROM production_generations WHERE id = $1 AND review = 'approved'", [d.voice])).rows[0].n, 1);
});

test("safe changes still synchronise: a scene nothing depends on can be updated, and new scenes added; assets and untouched scenes are unchanged", async () => {
  const pid = await makeProject(db, { name: "safe updates", beats: [{ status: "approved", scenes: scenesOf(4) }] });
  const rows = await prepared(db, pid);
  await addDownstream(db, pid, rows[0].id); // scene 1 is protected and NOT changed
  const asset = (await db.query("INSERT INTO production_assets (project_id, kind, code, name, name_key) VALUES ($1,'character','CHAR001','Asha','asha') RETURNING id", [pid])).rows[0].id;
  const keep = async () => JSON.stringify([(await db.query("SELECT * FROM production_assets WHERE project_id = $1 ORDER BY id", [pid])).rows, (await db.query("SELECT * FROM production_generations WHERE project_id = $1 ORDER BY id", [pid])).rows, (await db.query("SELECT * FROM production_shots WHERE project_id = $1 ORDER BY id", [pid])).rows, (await db.query("SELECT id, code, content_hash, revision FROM production_scenes WHERE project_id = $1 AND id = ANY($2) ORDER BY id", [pid, [rows[0].id, rows[1].id]])).rows]);
  const before = await keep();
  await editLine(db, pid, 2, "A line in scene three, which has nothing attached."); // scene 3: no shot, no voice, no prompt
  const upd = await route("POST", `/api/production/${pid}/blueprint/sync`, {});
  assert.equal(upd.status, 200); assert.equal(upd.json.classification, "safe_update");
  assert.equal((await db.query("SELECT revision FROM production_scenes WHERE id = $1", [rows[2].id])).rows[0].revision, 2, "only the unprotected scene was updated");
  assert.equal(await keep(), before, "assets, approved voices, shots and the protected scenes are exactly as before");
  await appendScene(db, pid);
  const add = await route("POST", `/api/production/${pid}/blueprint/sync`, {});
  assert.equal(add.status, 200); assert.equal(add.json.classification, "additive");
  assert.equal((await counts(db, pid)).scenes, 5); assert.equal(await keep(), before);
  assert.ok(asset);
});

test("8. between a preview and the re-read the project can change: the re-read decides on the state it actually finds, under the project lock", async () => {
  const pid = await makeProject(db, { name: "race" });
  const [, s1] = await prepared(db, pid);
  await editLine(db, pid, 1, "Edited while nothing depends on it.");
  assert.equal((await previewBlueprintSync(db, pid)).classification, "safe_update", "the preview says this is safe");
  // another request is writing this project right now (holds its row lock)
  const holder = await db.connect();
  await holder.query("BEGIN");
  await holder.query("SELECT 1 FROM ai_movie_projects WHERE id = $1 FOR UPDATE", [pid]);
  let finished = false;
  const sync = guardedBlueprintSync(db, pid, { actorUserId: 1 }).then((r) => { finished = true; return r; });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(finished, false, "the re-read waits for the writer");
  // meanwhile a shot + approved voice appear on that scene, so the earlier 'safe' preview is no longer true
  const element = (await holder.query("SELECT id FROM production_scene_elements WHERE scene_id = $1 AND kind = 'dialogue' ORDER BY order_index LIMIT 1", [s1.id])).rows[0].id;
  await holder.query("INSERT INTO production_generations (project_id, kind, element_id, version, prompt, status, review) VALUES ($1,'audio',$2,1,'p','ready','approved')", [pid, element]);
  await holder.query("COMMIT"); holder.release();
  const result = await sync;
  assert.equal(result.status, "conflict", "re-evaluated under the lock: a voice now depends on the line");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM production_generations WHERE project_id = $1 AND review = 'approved'", [pid])).rows[0].n, 1, "the approved voice survived");
  assert.equal((await db.query("SELECT revision FROM production_scenes WHERE id = $1", [s1.id])).rows[0].revision, 1, "the scene was not rewritten");
});

test("8. concurrent synchronisation and preparation stay safe: one does the work, nothing is duplicated, nothing throws, no lock is left", async () => {
  const pid = await makeProject(db, { name: "concurrent", beats: [{ status: "approved", scenes: scenesOf(5) }] });
  const results = await Promise.all([
    prepareProduction(db, pid, { actorUserId: 1 }), guardedBlueprintSync(db, pid, { actorUserId: 1 }),
    guardedBlueprintSync(db, pid, { actorUserId: 1 }), prepareProduction(db, pid, { actorUserId: 1 }),
  ]);
  assert.ok(results.every((r) => ["prepared", "already_prepared", "synced", "unchanged", "initial"].includes(r.status)), results.map((r) => r.status).join());
  const c = await counts(db, pid);
  assert.equal(c.scenes, 5); assert.equal(c.versions, 1); assert.equal(c.blueprints, 1);
  assert.equal((await db.query("SELECT count(DISTINCT source_key)::int AS n FROM production_scenes WHERE project_id = $1", [pid])).rows[0].n, 5);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND classid = 7117")).rows[0].n, 0, "no lock left behind");
});

test("Auto Production treats a synchronisation conflict as needing the director, once, without retrying", async () => {
  for (const [code, next] of [["sync_conflict", "review_sync_conflict"], ["approval_required", "confirm_approval"]]) {
    for (const run of [runPrepare, runShotDivision]) {
      const calls = []; const jobs = [];
      const api = async (method, path) => { calls.push(`${method} ${path}`); return { ok: false, status: 409, data: { code, error: "Production already holds work that no longer matches. Nothing was changed." } }; };
      const out = await run({ projectId: 7, api, setJob: async (p) => { jobs.push(p); }, listScenes: async () => [], isCancelled: async () => false });
      assert.equal(out.status, "needs_attention", `${run.name}/${code}`); assert.equal(out.next, next);
      assert.deepEqual(calls, ["POST /api/production/7/blueprint/sync"], "one call; nothing else started; no retry");
      assert.equal(jobs.at(-1).status, "needs_attention"); assert.match(jobs.at(-1).message, /nothing was changed/i);
    }
  }
});

test("12. the legacy unguarded route is gone: the guarded route is the only handler for blueprint/sync", () => {
  const dir = new URL("../", import.meta.url);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".js"));
  const defining = files.filter((f) => /app\.post\("\/api\/production\/:projectId\/blueprint\/sync"/.test(fs.readFileSync(new URL(f, dir), "utf8")));
  assert.deepEqual(defining, ["blueprintSyncGuard.js"]);
  const server = fs.readFileSync(new URL("server.js", dir), "utf8");
  assert.match(server, /registerBlueprintSyncRoutes\(app, db, requireRole\)/);
});

test("15. nothing here reaches a paid provider", () => {
  for (const file of ["../blueprintSyncGuard.js", "../productionPreparation.js", "../stageApprovals.js", "../csrfGuard.js", "../internalCalls.js"]) {
    const src = fs.readFileSync(new URL(file, import.meta.url), "utf8");
    const imports = [...src.matchAll(/^import .* from "(.+)";?$/gm)].map((m) => m[1]);
    for (const bad of ["./providers.js", "./generations.js", "./generationUnits.js", "@google/genai", "./modelRouting.js", "./pipelineRoutes.js", "./autoProduction.js"]) assert.ok(!imports.includes(bad), `${file} must not import ${bad}`);
  }
});
