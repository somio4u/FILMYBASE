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

// The entry written into stage_status.<stage>. Fields that are not known are left OUT (never invented). `status` stays "approved" so every
// existing reader keeps working; everything else is additive.
//   provenance.kind  "human" (default)  a person clicked/confirmed:        via "approve" | "confirmation", approvedBy {id,name}
//                    "agent"            an AI worker acted FOR a person:   via "agent", initiator, onBehalfOf {id,name}  -- never approvedBy
//                    "system"           the app set it itself:             via "system", source ("convert", "creation", ...)
//                    "trusted_import"   an uploaded/imported final script: via "trusted_import", source
export function approvalEntry({ user = null, provenance = null, screenplayVersion = null, contentIdentity = null, via = null, source = null, now = new Date() } = {}) {
  const kind = provenance?.kind ?? "human";
  const person = user && user.id != null ? { id: user.id, name: user.name ?? user.username ?? null } : null;
  const base = {
    status: "approved", feedback: null, approvedAt: now.toISOString(),
    ...(screenplayVersion != null ? { screenplayVersion } : {}), ...(contentIdentity ? { contentIdentity } : {}),
  };
  if (kind === "agent") return { ...base, via: "agent", initiator: provenance.initiator ?? null, ...(person ? { onBehalfOf: person } : {}) };
  if (kind === "system") return { ...base, via: "system", ...((source ?? provenance.source) ? { source: source ?? provenance.source } : {}) };
  if (kind === "trusted_import") return { ...base, via: "trusted_import", ...((source ?? provenance.source) ? { source: source ?? provenance.source } : {}) };
  return { ...base, ...(person ? { approvedBy: person } : {}), via: via ?? "approve" };
}

const VIA_PROVENANCE = { approve: "human", confirmation: "confirmed_human", agent: "agent", system: "system", trusted_import: "trusted_import" };
const INITIATOR_NAMES = { draft_agent: "the Auto Screenplay Agent", auto_production: "Auto Production" };
const SOURCE_NAMES = { convert: "converted from a Movie", creation: "project creation", draft_from_screenplay: "draft made from an uploaded screenplay", seed: "built-in project", upload: "uploaded final screenplay", screenplay_import: "imported screenplay" };
const day = (iso) => (iso ? ` on ${String(iso).slice(0, 10)}` : "");
const nameOf = (person) => person?.name ?? "a signed-in user";

// What KIND of approval record this is (never guessed: no `via` means an old record whose approver is unknown).
function provenanceOfEntry(entry) {
  if (entry.inherited) return "inherited";
  if (entry.via === undefined || entry.via === null) return "legacy_recorded";
  return VIA_PROVENANCE[entry.via] ?? "unknown";
}
function labelOf(provenance, entry) {
  switch (provenance) {
    case "human": return entry.approvedBy ? `Approved by ${nameOf(entry.approvedBy)}${day(entry.approvedAt)}` : `Approved${day(entry.approvedAt)} (approver not recorded)`;
    case "confirmed_human": return `Confirmed by ${nameOf(entry.approvedBy)}${day(entry.approvedAt)}`;
    case "agent": return `Approved by ${INITIATOR_NAMES[entry.initiator] ?? "an automatic worker"}${entry.onBehalfOf ? ` on behalf of ${nameOf(entry.onBehalfOf)}` : ""}${day(entry.approvedAt)}`;
    case "system": return `Set by the system (${SOURCE_NAMES[entry.source] ?? entry.source ?? "automatic"})${day(entry.approvedAt)}`;
    case "trusted_import": return `Imported as the final screenplay (${SOURCE_NAMES[entry.source] ?? entry.source ?? "import"})${day(entry.approvedAt)}`;
    case "legacy_recorded": return "Approved before approvals were recorded (the approver is unknown)";
    case "inherited": { const { inherited: _i, ...original } = entry; const inner = provenanceOfEntry(original); return `Copied from the original project. Originally: ${labelOf(inner, original)}`; }
    default: return "Approved (a kind of record this version does not recognise)";
  }
}

function classify(key, entry, currentIdentity) {
  if (!entry) return { state: "not_started", provenance: "none", label: "Not started." };
  const detail = {
    ...(entry.approvedBy ? { approvedBy: entry.approvedBy } : {}), ...(entry.approvedAt ? { approvedAt: entry.approvedAt } : {}),
    ...(entry.onBehalfOf ? { onBehalfOf: entry.onBehalfOf } : {}), ...(entry.initiator ? { initiator: entry.initiator } : {}),
    ...(entry.screenplayVersion != null ? { screenplayVersion: entry.screenplayVersion } : {}), ...(entry.via ? { via: entry.via } : {}),
    ...(entry.source ? { source: entry.source } : {}),
    ...(entry.inherited ? { inherited: true, inheritedFrom: entry.inheritedFrom ?? null } : {}),
  };
  if (entry.status === "approved") {
    if (entry.via === LEGACY_VIA) return { state: "inferred", provenance: "inferred", label: "Assumed approved: an older project that never recorded an approval." };
    const provenance = provenanceOfEntry(entry);
    const original = entry.inherited ? provenanceOfEntry({ ...entry, inherited: false }) : null;
    const label = labelOf(provenance, entry);
    if (key === "screenplay" && entry.contentIdentity && currentIdentity && entry.contentIdentity !== currentIdentity) {
      return { state: "stale", provenance, ...(original ? { originalProvenance: original } : {}), label: `Changed since it was approved. Earlier: ${label}`, ...detail };
    }
    return { state: "recorded", provenance, ...(original ? { originalProvenance: original } : {}), label, ...detail };
  }
  if (entry.status === "pending") return entry.feedback ? { state: "rejected", provenance: "none", label: "Changes were requested.", feedback: entry.feedback } : { state: "pending", provenance: "none", label: "Waiting for approval." };
  if (entry.status === "error") return { state: "error", provenance: "none", label: "The last attempt reported an error.", feedback: entry.feedback ?? null };
  return { state: "not_started", provenance: "none", label: "Not started." };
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
    for (const key of STAGE_KEYS) stageApprovals[key] = key in backfill ? { state: "inferred", provenance: "inferred", label: "Assumed approved: an older project that never recorded an approval." } : { state: "not_started", provenance: "none", label: "Not started." };
  }
  if (!recordedStatus.screenplay && stageApprovals.screenplay.state === "not_started") {
    const beats = Array.isArray(backfill?.screenplayBeats) ? backfill.screenplayBeats : [];
    if (screenplayLooksApprovedByHand(backfill)) stageApprovals.screenplay = { state: "inferred", provenance: "inferred", label: "Assumed approved: an older project that never recorded an approval." };
    else if (beats.length > 0) stageApprovals.screenplay = { state: "pending", provenance: "none", label: "Waiting for approval." };
  }
  return { stageStatus, stageApprovals, contentIdentity: currentIdentity };
}

const REASONS = {
  inferred: "This screenplay is only ASSUMED approved (an older project that never recorded an approval).",
  stale: "The screenplay changed after it was approved.",
  pending: "The screenplay is not approved yet.",
  rejected: "Changes were requested, so the screenplay is not approved.",
  error: "The screenplay stage reported an error, so it is not approved.",
  not_started: "There is no approved screenplay yet.",
};
const AUTHORISING = ["human", "confirmed_human", "agent", "system", "trusted_import", "legacy_recorded"];

// ONE place that decides what an approval may authorise. `satisfies`:
//   legacyGuards     what the existing, non-destructive guards have always accepted (stage_status.screenplay.status === "approved"); kept as is so
//                    nothing that works today stops working
//   production       reading the screenplay into Production (prepare)
//   destructiveSync  re-reading it over existing production data
// The last two need a RECORDED approval (not inferred, pending, rejected or stale) of a kind this version recognises.
export function evaluateScreenplayApproval(row) {
  const approval = describeStageApprovals(row).stageApprovals.screenplay;
  const underlying = approval.provenance === "inherited" ? approval.originalProvenance : approval.provenance;
  const authorised = approval.state === "recorded" && AUTHORISING.includes(underlying);
  const reason = authorised ? null : approval.state === "recorded" ? "The approval record is of a kind this version does not recognise, so it cannot authorise production work." : (REASONS[approval.state] ?? REASONS.not_started);
  return { ...approval, satisfies: { legacyGuards: row?.stage_status?.screenplay?.status === "approved", production: authorised, destructiveSync: authorised }, reason };
}

// The stage record to store when `entries` are written. An OLD project with an EMPTY record looks "approved everywhere" only because the record is empty:
// the first write must keep the other stages looking that way (as inferred placeholders), or recording one stage would silently ask for a re-review.
// Returns [valueIfTheRecordIsEmpty, valueToMergeIfItIsNot]; apply both in ONE statement (see stageWriteSql) so there is no race.
export function stageWriteValues(backfill, entries) {
  return [{ ...legacyStageEntries(backfill), ...entries }, entries];
}
export const stageWriteSql = "CASE WHEN stage_status = '{}'::jsonb THEN $1::jsonb ELSE stage_status || $2::jsonb END";
// Pure version (for tests and for callers that already hold the record)
export function stageWrite(existing, backfill, entries) {
  return Object.keys(existing ?? {}).length === 0 ? { ...legacyStageEntries(backfill), ...entries } : { ...existing, ...entries };
}

