// Production preparation: reading an APPROVED screenplay into Production, safely, and telling the owner the truth about where things stand.
//
//   getPreparationStatus   READ-ONLY. What is approved, what production holds, whether they agree, what the next action is.
//   prepareProduction      the explicit action (POST). Free: it calls no AI and starts no paid work. Safe to repeat and to run twice at once.
//   confirmScreenplayApproval  turns an inferred/stale approval into a recorded one (who, when, which content). Never edits the screenplay.
//   registerProductionAfterApproval  what the approval paths call after a person approves the screenplay: prepare, never throw.
//   describeAutoProductionJob   a stored Auto Production message is history; this marks it when it no longer matches the project.
//
// Rules this file keeps (Phase 2 safeguards):
//   * only a genuinely RECORDED approval can prepare production (inferred / pending / rejected / stale cannot);
//   * if production already holds scenes that disagree with the screenplay, NOTHING is changed -- it is reported for review
//     (scene identity is still positional, so silently re-mapping scenes could attach old work to the wrong scene);
//   * existing scenes, shots, assets and generated media are never deleted, overwritten or remapped here;
//   * errors shown or stored are sanitised: no credentials, tokens, connection strings or raw provider text.
import { describeStageApprovals, approvalEntry, evaluateScreenplayApproval, legacyStageEntries, screenplayContentIdentity } from "./stageApprovals.js";
import { ensureDraftBlueprint, latestBlueprint, onScreenplayApproved, registerScreenplayVersion } from "./blueprint.js";
import { previewScreenplayScenes } from "./screenplayAnalysis.js";

const httpError = (message, status = 400, code = null) => Object.assign(new Error(message), { status, code });
const LOCK_KEY = 7117; // advisory-lock namespace for "prepare production" (the project id is the second key)
export const PREPARATION_LOCK_KEY = LOCK_KEY; // the same lock serialises the guarded re-read (blueprintSyncGuard.js)

// ---------------------------------------------------------------------------
// Sanitising
// ---------------------------------------------------------------------------
export function sanitizeError(error) {
  if (error == null) return "Something went wrong.";
  let text = String(error?.message ?? error).replace(/\s+/g, " ").trim();
  if (!text) return "Something went wrong.";
  text = text
    .replace(/\b(api[_-]?key|token|secret|password|passwd|pwd|authorization)\b\s*[:=]\s*\S+/gi, "$1=[removed]")
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"]+/gi, "[link removed]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [removed]")
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, "[key removed]")
    .replace(/\bsk-[A-Za-z0-9_-]{10,}/g, "[key removed]");
  return text.slice(0, 300);
}

// ---------------------------------------------------------------------------
// Audit events (existing production_audit_events table; no schema change)
// ---------------------------------------------------------------------------
const PLANNING_ACTIONS = ["production_planning_ok", "production_planning_failed", "production_planning_conflict"];

export async function recordPlanningOutcome(db, projectId, { ok, status, message = null, trigger = "prepare", actorUserId = null, detail = {} }) {
  const action = ok ? "production_planning_ok" : status === "conflict" ? "production_planning_conflict" : "production_planning_failed";
  try {
    await db.query(
      "INSERT INTO production_audit_events (project_id, actor_user_id, action, entity, detail) VALUES ($1,$2,$3,'production_planning',$4)",
      [projectId, actorUserId, action, JSON.stringify({ status, trigger, message: message ? sanitizeError(message) : null, ...detail })]
    );
  } catch { /* recording the outcome must never break the action itself */ }
}

// A safe audit row: codes and counts only. The detail is sanitised and size-limited; screenplay text, credentials and provider responses never go in.
export async function recordAudit(db, projectId, action, detail = {}, actorUserId = null) {
  const clean = JSON.parse(JSON.stringify(detail, (key, value) => (typeof value === "string" ? sanitizeError(value) : value)));
  const text = JSON.stringify(clean);
  try {
    await db.query("INSERT INTO production_audit_events (project_id, actor_user_id, action, entity, detail) VALUES ($1,$2,$3,'approval_and_sync',$4)", [projectId, actorUserId, action, text.length <= 4000 ? text : JSON.stringify({ truncated: true })]);
  } catch { /* an audit failure must never break the action */ }
}

async function latestPlanning(db, projectId) {
  const row = (await db.query("SELECT action, detail, created_at FROM production_audit_events WHERE project_id = $1 AND action = ANY($2) ORDER BY id DESC LIMIT 1", [projectId, PLANNING_ACTIONS])).rows[0];
  if (!row) return { status: "never", at: null, message: null };
  const status = row.action === "production_planning_ok" ? "ok" : row.action === "production_planning_failed" ? "failed" : "needs_review";
  return { status, at: row.created_at, message: row.detail?.message ?? null };
}

// ---------------------------------------------------------------------------
// Live production numbers (what counters and job messages are checked against)
// ---------------------------------------------------------------------------
export async function liveCounts(db, projectId) {
  const r = (await db.query(
    `SELECT (SELECT count(*)::int FROM production_scenes WHERE project_id = $1) AS scenes_total,
            (SELECT count(*)::int FROM production_scenes WHERE project_id = $1 AND in_latest) AS scenes,
            (SELECT count(*)::int FROM production_shots s JOIN production_scenes sc ON sc.id = s.scene_id WHERE s.project_id = $1 AND sc.in_latest) AS shots`, [projectId])).rows[0];
  return { scenesTotal: r.scenes_total, scenes: r.scenes, shots: r.shots };
}

// A stored Auto Production message is a record of what the run said THEN. It is only shown as current while it still matches production.
export function describeAutoProductionJob(job, live) {
  if (!job) return null;
  // Only a message that CLAIMS readiness (waiting for the person, or done) can become untrue. A failure, "needs attention" or "cancelled"
  // message explains what went wrong and must always be shown exactly as stored.
  const claimsReadiness = job.status === "waiting_for_you" || job.status === "done";
  const noScenes = (live?.scenes ?? 0) === 0;
  const claimsShots = job.phase === "shots" && job.status === "waiting_for_you" && (live?.shots ?? 0) === 0;
  if (!claimsReadiness || !(noScenes || claimsShots)) return { ...job, stale: false };
  return {
    ...job, stale: true, historicalMessage: job.message ?? null,
    message: `An earlier Auto Production run is recorded for this project, but it no longer matches what Production holds now (${live?.scenes ?? 0} scene${live?.scenes === 1 ? "" : "s"}, ${live?.shots ?? 0} shot${live?.shots === 1 ? "" : "s"}). Nothing from that run is showing.`,
  };
}

// ---------------------------------------------------------------------------
// Status (read-only)
// ---------------------------------------------------------------------------
const MESSAGES = {
  not_prepared: "The screenplay is approved but has not been read into Production yet.",
  partial: "Production holds the scenes but is missing its screenplay version record or its draft Blueprint.",
  conflict: "Production already holds scenes that no longer match the screenplay. Nothing was changed; this needs a person to review it.",
  blocked: "No scenes could be read from the screenplay.",
};
const NEEDS_APPROVAL = {
  inferred: "This screenplay looks approved only because it is an older project that never recorded an approval. Confirm it to continue.",
  stale: "The screenplay changed after it was approved. Confirm the approval again to continue.",
  pending: "The screenplay is not approved yet. Approve it first.",
  rejected: "Changes were requested on the screenplay. Approve it first.",
  error: "The screenplay stage reported an error. Approve it first.",
  not_started: "There is no approved screenplay yet.",
};

async function loadProject(db, projectId) {
  const id = Number(projectId);
  if (!Number.isInteger(id) || id <= 0) throw httpError("Not a valid project.", 400);
  const row = (await db.query("SELECT id, pasted_text, backfill, stage_status, auto_production_job FROM ai_movie_projects WHERE id = $1", [id])).rows[0];
  if (!row) throw httpError("Project not found.", 404);
  return row;
}

export async function getPreparationStatus(db, projectId) {
  const row = await loadProject(db, projectId);
  const { contentIdentity } = describeStageApprovals(row);
  const evaluated = evaluateScreenplayApproval(row);
  const { satisfies, reason: approvalReason, ...approval } = evaluated;
  const counts = await liveCounts(db, row.id);
  const version = (await db.query("SELECT max(version) AS v FROM production_screenplay_versions WHERE project_id = $1", [row.id])).rows[0].v ?? null;
  const blueprint = await latestBlueprint(db, row.id);

  const expected = previewScreenplayScenes(row);
  const existing = new Map((await db.query("SELECT source_key, content_hash FROM production_scenes WHERE project_id = $1 AND in_latest", [row.id])).rows.map((r) => [r.source_key, r.content_hash]));
  const want = new Map(expected.map((s) => [s.key, s.contentHash]));
  const conflict = {
    expected: want.size, existing: existing.size, hiddenScenes: counts.scenesTotal - counts.scenes,
    missing: [...want.keys()].filter((k) => !existing.has(k)).length,
    extra: [...existing.keys()].filter((k) => !want.has(k)).length,
    changed: [...want.keys()].filter((k) => existing.has(k) && existing.get(k) !== want.get(k)).length,
  };
  const hasProductionRows = counts.scenesTotal > 0;
  const disagrees = conflict.missing + conflict.extra + conflict.changed > 0 || (hasProductionRows && existing.size === 0);

  let readiness;
  if (want.size === 0 && !hasProductionRows) readiness = "blocked";
  else if (!hasProductionRows) readiness = "not_prepared";
  else if (disagrees) readiness = "conflict";
  else if (version == null || !blueprint) readiness = "partial";
  else readiness = "prepared";

  const planningRaw = await latestPlanning(db, row.id);
  const planning = readiness === "prepared" ? { ...planningRaw, status: "ok" } : planningRaw;
  const approved = satisfies.production;

  let action = null;
  let blockedReason = null;
  if (!approved) {
    blockedReason = approval.state === "recorded" ? approvalReason : (NEEDS_APPROVAL[approval.state] ?? NEEDS_APPROVAL.not_started);
    if (approval.state === "inferred" || approval.state === "stale") action = "confirm_approval";
  } else if (readiness === "conflict") { action = "review_conflict"; blockedReason = MESSAGES.conflict; }
  else if (readiness === "blocked") blockedReason = MESSAGES.blocked;
  else if (readiness === "not_prepared" || readiness === "partial") action = planning.status === "failed" ? "retry" : "prepare";
  const canPrepare = approved && (readiness === "not_prepared" || readiness === "partial");

  return {
    projectId: row.id, approval, approved, readiness, canPrepare, action, blockedReason,
    message: readiness === "prepared" ? `Production is prepared: ${counts.scenes} scene${counts.scenes === 1 ? "" : "s"}.` : MESSAGES[readiness],
    planning,
    production: { scenes: counts.scenes, scenesInLatest: counts.scenes, shots: counts.shots, screenplayVersion: version, blueprint: blueprint ? { version: blueprint.version, status: blueprint.status } : null },
    ...(readiness === "conflict" ? { conflict } : {}),
    screenplayContentIdentity: contentIdentity,
    job: describeAutoProductionJob(row.auto_production_job, counts),
  };
}

// ---------------------------------------------------------------------------
// Prepare (explicit action)
// ---------------------------------------------------------------------------
export async function prepareProduction(db, projectId, { actorUserId = null, deps = {}, trigger = "prepare" } = {}) {
  const first = await getPreparationStatus(db, projectId); // 400/404 for a bad project
  if (!first.approved) return blocked(first);

  const client = await db.connect();
  let locked = false;
  let unlockFailed = false;
  try {
    // One preparation per project at a time. A second request waits here, then finds the work already done.
    await client.query("SELECT pg_advisory_lock($1, $2)", [LOCK_KEY, first.projectId]);
    locked = true;
    const st = await getPreparationStatus(db, projectId);
    if (!st.approved) return blocked(st);
    const id = st.projectId;

    if (st.readiness === "prepared") return { ok: true, status: "already_prepared", message: st.message, ...pick(st) };
    if (st.readiness === "blocked") return { ok: false, status: "blocked", message: st.blockedReason ?? MESSAGES.blocked, ...pick(st) };
    if (st.readiness === "conflict") {
      if (st.planning.status !== "needs_review") await recordPlanningOutcome(db, id, { ok: false, status: "conflict", message: MESSAGES.conflict, trigger, actorUserId, detail: { conflict: st.conflict } });
      return { ok: false, status: "conflict", message: MESSAGES.conflict, conflict: st.conflict, ...pick(st) };
    }
    if (st.readiness === "partial") {
      const version = await registerScreenplayVersion(db, id, "preparation");
      await ensureDraftBlueprint(db, id, version.version);
      await recordPlanningOutcome(db, id, { ok: true, status: "repaired_partial", trigger, actorUserId, detail: { screenplayVersion: version.version } });
      return { ok: true, status: "repaired_partial", message: "The missing version record and draft Blueprint were added. Nothing else was changed.", ...pick(await getPreparationStatus(db, id)) };
    }
    // not_prepared: the same free routine the normal screenplay approval uses (reads scenes, records version 1, opens a draft Blueprint)
    const out = await (deps.onScreenplayApproved ?? onScreenplayApproved)(db, id, { actorUserId });
    if (!out?.analyzed) return { ok: false, status: "blocked", message: sanitizeError(out?.reason ?? MESSAGES.blocked), ...pick(st) };
    await recordPlanningOutcome(db, id, { ok: true, status: "prepared", trigger, actorUserId, detail: { scenes: out.summary?.scenes ?? null, screenplayVersion: out.screenplayVersion ?? null } });
    return { ok: true, status: "prepared", message: `Production was prepared: ${out.summary?.scenes ?? 0} scene${out.summary?.scenes === 1 ? "" : "s"} read, screenplay version ${out.screenplayVersion}, draft Blueprint opened.`, ...pick(await getPreparationStatus(db, id)) };
  } catch (error) {
    if (error?.status && error.status < 500) throw error; // a bad request (not a preparation failure) is passed on as it is
    const message = sanitizeError(error);
    await recordPlanningOutcome(db, first.projectId, { ok: false, status: "failed", message, trigger, actorUserId });
    return { ok: false, status: "failed", message: `Production could not be prepared: ${message} You can try again.`, retryable: true };
  } finally {
    if (locked) await client.query("SELECT pg_advisory_unlock($1, $2)", [LOCK_KEY, first.projectId]).catch(() => { unlockFailed = true; });
    client.release(unlockFailed ? true : undefined); // a connection that may still hold the lock is destroyed, never reused
  }
}

const pick = (st) => ({ readiness: st.readiness, production: st.production, approval: st.approval });
const blocked = (st) => ({ ok: false, status: "blocked", message: st.blockedReason ?? "The screenplay is not approved yet.", ...pick(st), action: st.action });

// What the screenplay-approval paths call right after a person approves. The approval has ALREADY succeeded; this never throws, never starts
// Auto Production, never calls a paid provider. The caller returns the outcome so the screen can tell "approved" from "production prepared".
export async function registerProductionAfterApproval(db, projectId, { actorUserId = null, deps = {} } = {}) {
  try {
    const r = await prepareProduction(db, projectId, { actorUserId, deps, trigger: "approval" });
    return { status: r.status, message: r.message, ...(r.conflict ? { conflict: r.conflict } : {}) };
  } catch (error) {
    const message = sanitizeError(error);
    await recordPlanningOutcome(db, projectId, { ok: false, status: "failed", message, trigger: "approval", actorUserId });
    return { status: "failed", message: `Production could not be prepared: ${message} You can try again from the Production page.` };
  }
}

// ---------------------------------------------------------------------------
// Confirm an approval (legacy / stale)
// ---------------------------------------------------------------------------
export async function confirmScreenplayApproval(db, projectId, { user = null } = {}) {
  const id = Number(projectId);
  if (!Number.isInteger(id) || id <= 0) throw httpError("Not a valid project.", 400);
  const client = await db.connect();
  try {
    // The project row is locked while the approval is read and written, so two people pressing Confirm at once cannot overwrite each other:
    // the second sees the first one's record and changes nothing.
    await client.query("BEGIN");
    const row = (await client.query("SELECT id, pasted_text, backfill, stage_status FROM ai_movie_projects WHERE id = $1 FOR UPDATE", [id])).rows[0];
    if (!row) { await client.query("ROLLBACK"); throw httpError("Project not found.", 404); }
    const { stageApprovals, contentIdentity } = describeStageApprovals(row);
    const state = stageApprovals.screenplay.state;
    if (state === "recorded") { await client.query("ROLLBACK"); return { changed: false, approval: stageApprovals.screenplay }; }
    if (state !== "inferred" && state !== "stale") { await client.query("ROLLBACK"); throw httpError(NEEDS_APPROVAL[state] ?? NEEDS_APPROVAL.not_started, 409, "not_confirmable"); }
    const version = (await client.query("SELECT max(version) AS v FROM production_screenplay_versions WHERE project_id = $1", [row.id])).rows[0].v ?? null;
    const previous = row.stage_status?.screenplay;
    const entry = {
      ...approvalEntry({ user, screenplayVersion: version, contentIdentity: contentIdentity ?? screenplayContentIdentity(row.backfill), via: "confirmation" }),
      ...(state === "stale" && previous ? { previous: { approvedBy: previous.approvedBy ?? null, approvedAt: previous.approvedAt ?? null, via: previous.via ?? null } } : {}),
    };
    // An old project with NO stage record looks "approved everywhere" only because the record is empty. The first write must keep the other
    // stages looking exactly as they did (marked as inferred), or confirming one stage would silently ask for a re-review of the rest.
    const legacy = Object.keys(row.stage_status ?? {}).length === 0 ? legacyStageEntries(row.backfill) : {};
    await client.query(
      "UPDATE ai_movie_projects SET stage_status = COALESCE(stage_status, '{}'::jsonb) || $1::jsonb, updated_at = now() WHERE id = $2",
      [JSON.stringify({ ...legacy, screenplay: entry }), row.id]
    );
    // audited in the same transaction: ids, states and the kind of approval only (no screenplay text)
    await client.query(
      "INSERT INTO production_audit_events (project_id, actor_user_id, action, entity, detail) VALUES ($1,$2,'screenplay_approval_confirmed','approval_and_sync',$3)",
      [row.id, user?.id ?? null, JSON.stringify({ previousState: state, via: "confirmation", screenplayVersion: version, placeholdersWritten: Object.keys(legacy) })]
    );
    await client.query("COMMIT");
    return { changed: true, approval: describeStageApprovals({ stage_status: { screenplay: entry }, backfill: row.backfill }).stageApprovals.screenplay };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------------------
// Routes (admin only; same gate as every other /api/production route)
// ---------------------------------------------------------------------------
export function registerPreparationRoutes(app, db, requireRole, { allowedOrigin = null } = {}) {
  const admin = requireRole("admin");
  // The login cookie is sent on cross-site requests (the page and the server live on different sites), and a POST without a JSON body is a
  // "simple" request that needs no permission from the server's CORS rules. So a state-changing request that names another website as its
  // origin is refused here. Requests with no Origin header (not from a web page) are unaffected; they still need the login.
  const sameSiteOnly = (req, res, next) => {
    const origin = req.headers.origin;
    if (allowedOrigin && origin && origin !== allowedOrigin) { res.status(403).json({ error: "This request came from another website and was refused." }); return; }
    next();
  };
  const wrap = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (error) {
      if (!error.status) console.error("Production preparation route failed:", sanitizeError(error));
      res.status(error.status ?? 500).json({ error: error.status ? error.message : "Something went wrong. Please try again." });
    }
  };
  // READ-ONLY: opening the Production page may show that preparation is missing; it never prepares anything by itself.
  app.get("/api/production/:projectId/preparation", admin, wrap(async (req, res) => { res.json(await getPreparationStatus(db, req.params.projectId)); }));
  app.post("/api/production/:projectId/prepare", sameSiteOnly, admin, wrap(async (req, res) => {
    const result = await prepareProduction(db, req.params.projectId, { actorUserId: req.user?.id ?? null });
    const code = result.status === "failed" ? 500 : result.ok ? 200 : 409;
    res.status(code).json(result.ok ? result : { ...result, error: result.message });
  }));
  app.post("/api/production/:projectId/confirm-approval", sameSiteOnly, admin, wrap(async (req, res) => {
    // Confirming an approval is a person's act. This server's own workers (Auto Production, the Auto Screenplay Agent) may never do it for them.
    if (req.internalCall) { res.status(403).json({ error: "Only a person can confirm an approval." }); return; }
    res.json(await confirmScreenplayApproval(db, req.params.projectId, { user: req.user }));
  }));
}
