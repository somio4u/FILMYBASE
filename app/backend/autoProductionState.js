// The Auto Production job record is a small piece of state shown to the owner ("what is happening / what to do next") and read by the code that
// decides whether a phase may start. These pure rules keep it honest when a screenplay is approved again:
//   * approving the screenplay again must NEVER reset a later phase (a waiting-for-shot-approval marker, a finished plan, a stopped job);
//   * approval only writes the FIRST-step guidance ("the screenplay is read; next, create the shot division"), never starts anything.
// Nothing here touches the database or any provider.

export const PREPARE_READY_MESSAGE = "The characters, environments and properties are ready. Next, open the Storyboard Designer and press “Create shot division from screenplay”.";
const FRESH_MS = 15 * 60 * 1000;
const LATER_PHASES = new Set(["shots", "finish"]);
const isFresh = (job, now) => Boolean(job?.updatedAt) && now - Date.parse(job.updatedAt) < FRESH_MS;

// May this phase be started? `force` is the owner's explicit "Run again" / button and always may.
export function canStartPhase(job, phase, { force = false, now = Date.now() } = {}) {
  if (force) return true;
  if (job && (job.status === "done" || (job.status === "running" && isFresh(job, now)))) return false; // the rules that always existed
  if (phase === "prepare" && job && LATER_PHASES.has(job.phase)) return false; // re-approval never resets a later phase
  return true;
}

// The patch to store after a screenplay approval, or null when the existing record must be left alone.
export function guidanceJob(job, outcome, { now = new Date() } = {}) {
  if (job && (LATER_PHASES.has(job.phase) || job.status === "done" || (job.status === "running" && isFresh(job, now.getTime())))) return null;
  const updatedAt = now.toISOString();
  const base = { phase: "prepare", label: null, warnings: [], updatedAt };
  if (["prepared", "already_prepared", "repaired_partial"].includes(outcome?.status)) return { ...base, status: "waiting_for_you", next: "create_shots", message: PREPARE_READY_MESSAGE };
  if (outcome?.status === "conflict") return { ...base, status: "needs_attention", next: "review_sync_conflict", message: outcome.message };
  return { ...base, status: "needs_attention", next: null, message: outcome?.message ?? "Production could not be prepared." };
}
