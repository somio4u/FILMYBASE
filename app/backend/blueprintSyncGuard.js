// The guarded "re-read the screenplay into Production" (POST /api/production/:id/blueprint/sync) and its read-only impact preview.
//
// Why: re-reading a CHANGED screenplay used to overwrite production scenes by POSITION, and delete every dialogue line whose text changed. The
// database then cascade-deleted those lines' voice generations (approved ones too), prompts and shot-dialogue links, and shots stayed attached to
// scene rows whose content had become a different scene. This module makes that impossible:
//   * a RECORDED approval is required (not pending, rejected, inferred or stale);
//   * before anything is written the screenplay is compared with Production, under the project's row lock (so nothing can change between the check
//     and the write) and the same advisory lock the Prepare action uses (so the two never interleave);
//   * a scene that has anything depending on it (shots, generation units, exports, or voices / prompts / shot-dialogue links / timeline clips of a line
//     that would be deleted) is PROTECTED. If a re-read would touch a protected scene, nothing is written and the answer is a clear conflict;
//   * there is no override. Acknowledging a warning does not make a destructive re-read allowed; reconciling changed scenes waits for the
//     permanent scene-identity work.
// Still allowed: the first read (nothing exists yet), an unchanged re-read, adding scenes (new positions only), and updating a scene that nothing
// depends on. Nothing in this file calls an AI provider.
import { onScreenplayApproved } from "./blueprint.js";
import { previewScreenplayScenes } from "./screenplayAnalysis.js";
import { evaluateScreenplayApproval } from "./stageApprovals.js";
import { PREPARATION_LOCK_KEY, recordAudit, sanitizeError } from "./productionPreparation.js";

const httpError = (message, status = 400, code = null) => Object.assign(new Error(message), { status, code });
class SyncRefused extends Error {}

const CONFLICT_MESSAGE = "Production already holds work (shots, voices, prompts or media) that this change to the screenplay would remove or attach to different content. Nothing was changed. Re-reading changed scenes needs the permanent scene-identity feature, which is not available yet; the preview shows exactly what is affected.";

const one = async (q, sql, params) => (await q.query(sql, params)).rows[0];

// What depends on one existing scene, and on the dialogue lines a re-read would delete from it.
async function dependentsOf(q, sceneRow, newElementHashes) {
  const shots = await one(q, "SELECT count(*)::int AS n, count(*) FILTER (WHERE shot_status = 'approved')::int AS approved FROM production_shots WHERE scene_id = $1", [sceneRow.id]);
  const units = (await one(q, "SELECT count(*)::int AS n FROM production_generation_units WHERE scene_id = $1", [sceneRow.id])).n;
  const exportsN = (await one(q, "SELECT count(*)::int AS n FROM production_exports WHERE scene_id = $1", [sceneRow.id])).n;
  // the lines a re-read would delete: old lines whose text hash no longer appears (same matching the analysis uses)
  let deleted = [];
  if (newElementHashes) {
    const old = (await q.query("SELECT id, kind, text_hash FROM production_scene_elements WHERE scene_id = $1 ORDER BY order_index", [sceneRow.id])).rows;
    const pool = new Map();
    for (const o of old) pool.set(o.text_hash, [...(pool.get(o.text_hash) ?? []), o]);
    const keep = new Set();
    for (const h of newElementHashes) { const reuse = pool.get(h)?.shift(); if (reuse) keep.add(reuse.id); }
    deleted = old.filter((o) => !keep.has(o.id));
  }
  const ids = deleted.map((d) => d.id);
  let voices = { n: 0, approved: 0, media: 0 }, prompts = 0, links = 0, clips = 0;
  if (ids.length) {
    voices = await one(q, "SELECT count(*)::int AS n, count(*) FILTER (WHERE review = 'approved')::int AS approved, count(media_id)::int AS media FROM production_generations WHERE element_id = ANY($1)", [ids]);
    prompts = (await one(q, "SELECT count(*)::int AS n FROM production_prompts WHERE element_id = ANY($1)", [ids])).n;
    links = (await one(q, "SELECT count(*)::int AS n FROM production_shot_dialogue WHERE element_id = ANY($1)", [ids])).n;
    clips = (await one(q, "SELECT count(*)::int AS n FROM production_timeline_clips WHERE element_id = ANY($1)", [ids])).n;
  }
  const shotGenerations = shots.n ? (await one(q, "SELECT count(*)::int AS n, count(media_id)::int AS media FROM production_generations WHERE shot_id IN (SELECT id FROM production_shots WHERE scene_id = $1)", [sceneRow.id])) : { n: 0, media: 0 };
  return {
    sceneCode: sceneRow.code, sceneNumber: sceneRow.scene_number,
    shots: shots.n, approvedShots: shots.approved, generationUnits: units, exports: exportsN, shotGenerations: shotGenerations.n,
    dialogueLinesToDelete: deleted.filter((d) => d.kind === "dialogue").length, elementsToDelete: deleted.length,
    voiceGenerations: voices.n, approvedVoiceGenerations: voices.approved, prompts, shotDialogueLinks: links, timelineClips: clips,
    mediaFiles: (voices.media ?? 0) + (shotGenerations.media ?? 0),
  };
}
const isProtected = (d) => d.shots > 0 || d.generationUnits > 0 || d.exports > 0 || d.voiceGenerations > 0 || d.prompts > 0 || d.shotDialogueLinks > 0 || d.timelineClips > 0;

// Compares the screenplay with Production. READ-ONLY. `q` is a pool or a client (inside a transaction, so the answer is the one the write will see).
export async function computeSyncPlan(q, project) {
  const expected = previewScreenplayScenes(project);
  const existing = (await q.query("SELECT id, code, scene_number, source_key, heading, content_hash, order_index, in_latest FROM production_scenes WHERE project_id = $1 ORDER BY order_index", [project.id])).rows;
  const byKey = new Map(existing.map((s) => [s.source_key, s]));
  const expectedKeys = new Set(expected.map((e) => e.key));
  const counts = { expected: expected.length, existing: existing.filter((s) => s.in_latest).length, new: 0, unchanged: 0, moved: 0, rewritten: 0, removed: 0, revived: 0 };
  const protectedScenes = [], positionalConflicts = [];
  for (const exp of expected) {
    const row = byKey.get(exp.key);
    if (!row) { counts.new++; continue; }
    const headingDiffers = row.heading !== exp.heading;
    const revived = !row.in_latest;
    const changed = row.content_hash !== exp.contentHash || headingDiffers || revived;
    if (!changed) { if (row.order_index !== exp.order) counts.moved++; else counts.unchanged++; continue; }
    counts.rewritten++; if (revived) counts.revived++;
    if (headingDiffers) positionalConflicts.push({ sceneCode: row.code, sceneNumber: row.scene_number, reason: "A different scene now sits at this position; re-reading would overwrite the existing scene with it." });
    const d = await dependentsOf(q, row, exp.elementHashes);
    if (isProtected(d)) protectedScenes.push({ action: "rewrite", ...d });
  }
  for (const row of existing) {
    if (!row.in_latest || expectedKeys.has(row.source_key)) continue;
    counts.removed++;
    const d = await dependentsOf(q, row, null); // a scene that left the screenplay is only hidden, never deleted; hiding it would hide its shots
    if (d.shots > 0 || d.generationUnits > 0 || d.exports > 0) protectedScenes.push({ action: "hide", ...d });
  }
  let classification;
  if (existing.length === 0) classification = "initial";
  else if (protectedScenes.length > 0) classification = "conflict";
  else if (counts.rewritten > 0 || counts.removed > 0) classification = "safe_update";
  else if (counts.new > 0 || counts.moved > 0) classification = "additive";
  else classification = "unchanged";
  const sum = (key) => protectedScenes.reduce((n, s) => n + (s[key] ?? 0), 0);
  return {
    classification, safe: classification !== "conflict", counts, positionalConflicts, protectedScenes,
    impact: { dialogueLinesThatWouldBeDeleted: sum("dialogueLinesToDelete"), voiceGenerationsThatWouldBeDeleted: sum("voiceGenerations"), approvedVoicesThatWouldBeDeleted: sum("approvedVoiceGenerations"), promptsThatWouldBeDeleted: sum("prompts"), shotDialogueLinksThatWouldBeDeleted: sum("shotDialogueLinks"), shotsOnAffectedScenes: sum("shots"), mediaFilesInvolved: sum("mediaFiles") },
  };
}

const approvalView = (evaluated) => { const { satisfies, ...view } = evaluated; return { ...view, allowed: satisfies.destructiveSync }; };

// READ-ONLY: what a re-read would do right now. Writes nothing (not even an audit row).
export async function previewBlueprintSync(db, projectId) {
  const id = Number(projectId);
  if (!Number.isInteger(id) || id <= 0) throw httpError("Not a valid project.", 400);
  const project = (await db.query("SELECT id, pasted_text, backfill, stage_status FROM ai_movie_projects WHERE id = $1", [id])).rows[0];
  if (!project) throw httpError("Project not found.", 404);
  const approval = approvalView(evaluateScreenplayApproval(project));
  const plan = await computeSyncPlan(db, project);
  return { projectId: id, approval, ...plan, ...(approval.allowed ? {} : { safe: false, blockedBy: "approval_required" }), message: plan.classification === "conflict" ? CONFLICT_MESSAGE : null };
}

// The guarded re-read. Returns { ok, status, ... }: status is "initial" | "unchanged" | "additive" | "safe_update" (done), or "blocked" (approval) /
// "conflict" (protected work) / "no_screenplay" (nothing written). Throws only for a bad project (400/404) or a genuine failure.
export async function guardedBlueprintSync(db, projectId, { actorUserId = null, deps = {} } = {}) {
  const id = Number(projectId);
  if (!Number.isInteger(id) || id <= 0) throw httpError("Not a valid project.", 400);
  if (((await db.query("SELECT 1 FROM ai_movie_projects WHERE id = $1", [id])).rowCount) === 0) throw httpError("Project not found.", 404);
  const client = await db.connect();
  let locked = false, unlockFailed = false;
  try {
    await client.query("SELECT pg_advisory_lock($1, $2)", [PREPARATION_LOCK_KEY, id]); // never interleaves with Prepare production or another re-read
    locked = true;
    let verdict = null;
    const beforeWrite = async (tx, { project }) => {
      const approval = evaluateScreenplayApproval(project);
      if (!approval.satisfies.destructiveSync) { verdict = { status: "blocked", approval: approvalView(approval) }; throw new SyncRefused("approval"); }
      const plan = await computeSyncPlan(tx, project);
      verdict = { status: plan.classification, plan };
      if (plan.classification === "conflict") throw new SyncRefused("conflict");
    };
    let out;
    try {
      out = await (deps.onScreenplayApproved ?? onScreenplayApproved)(db, id, { actorUserId, beforeWrite });
    } catch (error) {
      if (!(error instanceof SyncRefused)) throw error;
      if (verdict.status === "blocked") {
        await recordAudit(db, id, "blueprint_sync_blocked", { code: "approval_required", approvalState: verdict.approval.state, provenance: verdict.approval.provenance }, actorUserId);
        return { ok: false, status: "blocked", code: "approval_required", approval: verdict.approval, message: verdict.approval.reason ?? "The screenplay is not approved." };
      }
      await recordAudit(db, id, "blueprint_sync_blocked", { code: "sync_conflict", counts: verdict.plan.counts, impact: verdict.plan.impact, protectedScenes: verdict.plan.protectedScenes.map((s) => s.sceneCode), positionalConflicts: verdict.plan.positionalConflicts.length }, actorUserId);
      return { ok: false, status: "conflict", code: "sync_conflict", message: CONFLICT_MESSAGE, preview: { classification: "conflict", safe: false, ...verdict.plan } };
    }
    if (!out?.analyzed) return { ok: false, status: "no_screenplay", analyzed: false, reason: sanitizeError(out?.reason ?? "No screenplay could be read.") };
    if (verdict?.plan && verdict.status !== "unchanged") await recordAudit(db, id, "blueprint_sync_ok", { classification: verdict.status, counts: verdict.plan.counts }, actorUserId);
    return { ok: true, status: verdict?.status ?? "unchanged", ...out, guarded: true, classification: verdict?.status ?? "unchanged" };
  } finally {
    if (locked) await client.query("SELECT pg_advisory_unlock($1, $2)", [PREPARATION_LOCK_KEY, id]).catch(() => { unlockFailed = true; });
    client.release(unlockFailed ? true : undefined);
  }
}

export function registerBlueprintSyncRoutes(app, db, requireRole) {
  const admin = requireRole("admin");
  const wrap = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (error) {
      if (!error.status) console.error("Blueprint sync route failed:", sanitizeError(error));
      res.status(error.status ?? 500).json({ error: error.status ? error.message : "Something went wrong. Nothing was changed. Please try again." });
    }
  };
  // READ-ONLY impact preview
  app.get("/api/production/:projectId/blueprint/sync-preview", admin, wrap(async (req, res) => { res.json(await previewBlueprintSync(db, req.params.projectId)); }));
  // Re-read the approved screenplay into Production (also what Auto Production does first). Guarded; the request body and query string are ignored on purpose.
  app.post("/api/production/:projectId/blueprint/sync", admin, wrap(async (req, res) => {
    const r = await guardedBlueprintSync(db, req.params.projectId, { actorUserId: req.user?.id ?? null });
    if (r.ok) { const { status, ok, ...body } = r; res.json(body); return; }
    if (r.status === "no_screenplay") { res.json({ analyzed: false, reason: r.reason }); return; } // the shape the old route used for "nothing to read"
    res.status(409).json({ error: r.message, code: r.code, ...(r.approval ? { approval: r.approval } : {}), ...(r.preview ? { preview: r.preview } : {}) });
  }));
}
