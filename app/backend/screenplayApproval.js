// The three screenplay-approval functions that used to live inside server.js, moved here so they can be tested.
// Everything they need from server.js (the AI asset helpers, the backfill saver, the background fillers) is handed in,
// so this file starts no server, calls no AI by itself, and NEVER starts Auto Production or paid work.
//
//   approveBeat   - approves one beat; approving the LAST beat by hand approves the whole stage
//   approveWhole  - "Approve all"
//   complete      - marks the stage approved (recording who, when and which content), refreshes the asset list, then registers the
//                   approved screenplay in Production (free, no AI). The two outcomes -- "approved" and "production prepared" -- are
//                   reported separately: the approval stays successful even if the preparation fails.
import { approvalEntry, screenplayContentIdentity, stageWriteSql, stageWriteValues } from "./stageApprovals.js";
import { registerProductionAfterApproval, sanitizeError } from "./productionPreparation.js";
import { guidanceJob } from "./autoProductionState.js";

// After a screenplay approval, leave the first-step guidance in the Auto Production job record (what the owner is told to do next). It never starts
// anything, and it never overwrites a later phase, a finished plan or a running job (see autoProductionState.js).
export async function recordApprovalGuidance(db, projectId, planning) {
  try {
    const job = (await db.query("SELECT auto_production_job FROM ai_movie_projects WHERE id = $1", [projectId])).rows[0]?.auto_production_job ?? null;
    const patch = guidanceJob(job, planning);
    if (patch) await db.query("UPDATE ai_movie_projects SET auto_production_job = COALESCE(auto_production_job, '{}'::jsonb) || $2::jsonb WHERE id = $1", [projectId, JSON.stringify(patch)]);
  } catch { /* guidance is a convenience: the approval and the preparation already happened */ }
}

export function createScreenplayApproval({
  db, saveBackfillField, fillBuffer, refreshAssetsInBackground, extractAssets, flattenForExtraction, getReferenceText,
  syncProductionQuietly, planApproveAll, midRefreshEvery = 5, log = console, prepareDeps = {},
}) {
  // The whole screenplay is approved (the last beat was approved by hand, or "Approve all" was pressed).
  // `provenance` says who is really approving: a person's click ({kind:"human"}, the default) or an AI worker acting for them ({kind:"agent", initiator}).
  async function complete(projectId, { actor = null, provenance = null } = {}) {
    const now = (await db.query("SELECT backfill FROM ai_movie_projects WHERE id = $1", [projectId])).rows[0];
    const entry = approvalEntry({ user: actor, provenance, contentIdentity: screenplayContentIdentity(now?.backfill), via: "approve" });
    // one statement: an old project with an EMPTY stage record keeps the other stages looking approved (as inferred placeholders)
    const [whenEmpty, merge] = stageWriteValues(now?.backfill, { screenplay: entry });
    await db.query(`UPDATE ai_movie_projects SET stage_status = ${stageWriteSql}, updated_at = now() WHERE id = $3`, [JSON.stringify(whenEmpty), JSON.stringify(merge), projectId]);
    // the silent asset-list refresh (best effort: the approval itself must still succeed if it fails)
    let assetRefresh = "ok";
    try {
      const latest = (await db.query("SELECT pasted_text, backfill FROM ai_movie_projects WHERE id = $1", [projectId])).rows[0];
      const referenceMaterialText = await getReferenceText(projectId);
      const assets = await extractAssets(flattenForExtraction(latest.pasted_text, latest.backfill, { includeCinematic: true }), referenceMaterialText);
      await db.query("UPDATE ai_movie_projects SET assets = $1, updated_at = now() WHERE id = $2", [JSON.stringify(assets), projectId]);
      syncProductionQuietly(db, projectId);
    } catch (error) {
      assetRefresh = "failed";
      log.error("Silent asset refresh failed after full screenplay approval (approval itself still succeeded):", sanitizeError(error));
    }
    // Register the approved screenplay in Production: free, no AI, no Auto Production. Never throws.
    const productionPlanning = await registerProductionAfterApproval(db, projectId, { actorUserId: actor?.id ?? null, deps: prepareDeps });
    await recordApprovalGuidance(db, projectId, productionPlanning);
    return { productionPlanning, assetRefresh };
  }

  // Approves one beat. `auto: true` is "Write the whole screenplay" approving a beat for the person (marked `autoApproved`); neither the stage
  // approval nor the production registration happens then -- those wait for the person's own "Approve all". Throws errors that carry a `status`.
  async function approveBeat(projectId, beatIndex, { auto = false, actor = null, provenance = null } = {}) {
    const fail = (status, message) => Object.assign(new Error(message), { status });
    if (!projectId) throw fail(400, "No project to approve into.");
    const project = (await db.query("SELECT backfill FROM ai_movie_projects WHERE id = $1", [projectId])).rows[0];
    if (!project) throw fail(404, "Project not found.");

    const screenplayBeats = project.backfill?.screenplayBeats ?? [];
    if (!Number.isInteger(beatIndex) || beatIndex < 0 || beatIndex >= screenplayBeats.length) throw fail(400, "Not a valid beat.");

    const { autoApproved: _wasAuto, ...rest } = screenplayBeats[beatIndex]; // approving by hand clears the "approved automatically" mark
    screenplayBeats[beatIndex] = { ...rest, status: "approved", ...(auto ? { autoApproved: true } : {}) };
    await saveBackfillField(projectId, "screenplayBeats", screenplayBeats);

    const allApproved = screenplayBeats.every((b) => b.status === "approved");
    if (auto) return { beatIndex, allApproved };
    if (allApproved) {
      return { beatIndex, allApproved, ...(await complete(projectId, { actor, provenance })) };
    }
    fillBuffer(projectId);
    const approvedCount = screenplayBeats.filter((b) => b.status === "approved").length;
    if (approvedCount % midRefreshEvery === 0) refreshAssetsInBackground(projectId);
    return { beatIndex, allApproved };
  }

  // "Approve all": every written beat becomes approved by the person and the whole stage is approved. Refused while any beat is not written yet.
  async function approveWhole(projectId, { actor = null, provenance = null } = {}) {
    const fail = (status, message) => Object.assign(new Error(message), { status });
    if (!projectId) throw fail(400, "No project to approve into.");
    const project = (await db.query("SELECT backfill FROM ai_movie_projects WHERE id = $1", [projectId])).rows[0];
    if (!project) throw fail(404, "Project not found.");
    const plan = planApproveAll(project.backfill?.screenplayBeats);
    if (plan.empty) throw fail(400, "There is no screenplay to approve yet.");
    const { unwritten } = plan;
    if (unwritten.length > 0) throw fail(400, `Beat${unwritten.length === 1 ? "" : "s"} ${unwritten.slice(0, 8).join(", ")} ${unwritten.length === 1 ? "is" : "are"} not written yet, so the whole screenplay cannot be approved. Write ${unwritten.length === 1 ? "it" : "them"} first.`);
    await saveBackfillField(projectId, "screenplayBeats", plan.beats);
    return { approved: plan.changed, allApproved: true, ...(await complete(projectId, { actor, provenance })) };
  }

  return { complete, approveBeat, approveWhole };
}
