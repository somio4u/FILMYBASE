// What "approved" means for a stage, kept apart from how it is shown. Pure functions: no database, no AI.
//
// A stage can be in one of these states (the `state` field of describeStageApprovals):
//   recorded     an approval is written in stage_status (it may carry who/when/which version; old ones carry neither -- nothing is invented)
//   inferred     an OLD project that has no stage_status at all but has content: the app has always treated that as approved, so screens keep
//                working, but it is NOT a recorded approval and must never satisfy a production guard
//   pending      waiting for the person
//   rejected     the person asked for changes (pending + feedback)
//   stale        approved, but the screenplay changed after it was approved (only judged when the approval recorded a content identity)
//   error        the last attempt failed
//   not_started  nothing there yet
import crypto from "node:crypto";

export const STAGE_KEYS = ["story", "synopsis", "characterArc", "threeAct", "plot", "screenplay"];

// A stable string for any JSON value: object keys sorted, so two reads of the same content always agree.
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stable(value[k])}`).join(",")}}`;
  return JSON.stringify(value ?? null);
}

// Identifies the screenplay CONTENT that production reads (heading, blocks, action, dialogue) -- not statuses, notes, tags or authors.
// Same fields screenplayParse.scenesFromBeats reads. Null when there are no scenes.
export function screenplayContentIdentity(backfill) {
  const beats = Array.isArray(backfill?.screenplayBeats) ? backfill.screenplayBeats : [];
  const scenes = beats.map((beat) => (Array.isArray(beat?.scenes) ? beat.scenes : []).map((s) => ({ sceneHeading: s?.sceneHeading ?? null, content: s?.content ?? null, action: s?.action ?? null, dialogue: s?.dialogue ?? null })));
  if (scenes.every((list) => list.length === 0)) return null;
  return crypto.createHash("sha256").update(stable(scenes)).digest("hex").slice(0, 32);
}

// The entry written into stage_status.<stage> when a person approves. Fields that are not known are left OUT (never invented).
export function approvalEntry({ user = null, screenplayVersion = null, contentIdentity = null, via = "approve", now = new Date() } = {}) {
  return {
    status: "approved", feedback: null,
    ...(user && user.id != null ? { approvedBy: { id: user.id, name: user.name ?? user.username ?? null } } : {}),
    approvedAt: now.toISOString(),
    ...(screenplayVersion != null ? { screenplayVersion } : {}),
    ...(contentIdentity ? { contentIdentity } : {}),
    via,
  };
}

function classify(key, entry, currentIdentity) {
  if (!entry) return { state: "not_started" };
  const detail = {
    ...(entry.approvedBy ? { approvedBy: entry.approvedBy } : {}), ...(entry.approvedAt ? { approvedAt: entry.approvedAt } : {}),
    ...(entry.screenplayVersion != null ? { screenplayVersion: entry.screenplayVersion } : {}), ...(entry.via ? { via: entry.via } : {}),
    ...(entry.inherited ? { inherited: true, inheritedFrom: entry.inheritedFrom ?? null } : {}),
  };
  if (entry.status === "approved") {
    if (entry.via === LEGACY_VIA) return { state: "inferred" }; // written only to keep an old project looking the way it always did
    if (key === "screenplay" && entry.contentIdentity && currentIdentity && entry.contentIdentity !== currentIdentity) return { state: "stale", ...detail };
    return { state: "recorded", ...detail };
  }
  if (entry.status === "pending") return entry.feedback ? { state: "rejected", feedback: entry.feedback } : { state: "pending" };
  if (entry.status === "error") return { state: "error", feedback: entry.feedback ?? null };
  return { state: "not_started" };
}

// Marker for entries the app wrote only to preserve how an old project looked (see legacyStageEntries). They are never real approvals.
export const LEGACY_VIA = "legacy_inferred";

// An OLD project's screenplay has no stage record, but every beat is marked approved by a person (none approved automatically by the
// "write the whole screenplay" loop). That is an approval the app can only INFER.
function screenplayLooksApprovedByHand(backfill) {
  const beats = Array.isArray(backfill?.screenplayBeats) ? backfill.screenplayBeats : [];
  return beats.length > 0 && beats.every((b) => b?.status === "approved" && !b?.autoApproved && Array.isArray(b?.scenes) && b.scenes.length > 0);
}

// When a stage record is first written for an old project that has none, the other stages must keep looking approved (the old rule treated
// an EMPTY stage_status as "everything in the backfill is approved"). These entries are marked so they are never mistaken for real approvals.
export function legacyStageEntries(backfill) {
  return Object.fromEntries(STAGE_KEYS.filter((k) => k !== "screenplay" && backfill && k in backfill).map((k) => [k, { status: "approved", feedback: null, via: LEGACY_VIA }]));
}

// row: { stage_status, backfill }. Returns:
//   stageStatus    what the screens already read (SAME shape and keys as before). Entries that are only inferred say "approved" but carry inferred: true.
//   stageApprovals the honest picture per stage: { state, approvedBy?, approvedAt?, ... }
export function describeStageApprovals(row) {
  const recordedStatus = row?.stage_status && typeof row.stage_status === "object" ? row.stage_status : {};
  const backfill = row?.backfill ?? {};
  const currentIdentity = screenplayContentIdentity(backfill);
  const stageApprovals = {};
  let stageStatus;
  if (Object.keys(recordedStatus).length > 0) {
    stageStatus = Object.fromEntries(Object.entries(recordedStatus).map(([k, v]) => [k, v?.via === LEGACY_VIA ? { ...v, inferred: true } : v]));
    for (const key of new Set([...STAGE_KEYS, ...Object.keys(recordedStatus)])) stageApprovals[key] = classify(key, recordedStatus[key], currentIdentity);
  } else {
    // A project saved before the review chain existed: everything already in its backfill has always counted as approved on screen.
    stageStatus = Object.fromEntries(Object.keys(backfill).map((key) => [key, { status: "approved", feedback: null, inferred: true }]));
    for (const key of STAGE_KEYS) stageApprovals[key] = key in backfill ? { state: "inferred" } : { state: "not_started" };
  }
  if (!recordedStatus.screenplay && stageApprovals.screenplay.state === "not_started") {
    const beats = Array.isArray(backfill?.screenplayBeats) ? backfill.screenplayBeats : [];
    if (screenplayLooksApprovedByHand(backfill)) stageApprovals.screenplay = { state: "inferred" };
    else if (beats.length > 0) stageApprovals.screenplay = { state: "pending" };
  }
  return { stageStatus, stageApprovals, contentIdentity: currentIdentity };
}
