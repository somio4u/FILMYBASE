// What a Story Studio project still needs "behind the scenes", worked out by plain reading. Nothing here writes to the
// database or calls an AI: the project page only REPORTS these things, and the owner (or a free repair call) acts on them.
// Before Phase 2.6 simply opening a project quietly started paid AI writing and saved changes; that is what this replaces.

// A scene-writing beat marked "generating" for longer than the threshold was abandoned (for example by a server restart).
export function isStuckBeat(beat, { now = Date.now(), stuckMs }) {
  if (!beat || beat.status !== "generating") return false;
  const startedAt = beat.generatingSince ? new Date(beat.generatingSince).getTime() : null;
  return !startedAt || now - startedAt > stuckMs;
}

// The free repair: put every abandoned beat back to "not started". Pure: returns the new list, never saves it.
export function reviveStuckBeats(beats, { now = Date.now(), stuckMs }) {
  let revived = 0;
  const next = beats.map((beat) => {
    if (!isStuckBeat(beat, { now, stuckMs })) return beat;
    revived += 1;
    return { scenes: null, status: "not_started", feedback: null };
  });
  return { beats: revived ? next : beats, revived };
}

export function describeMaintenance(row, { now = Date.now(), stuckMs }) {
  const backfill = row?.backfill ?? {};
  const beats = Array.isArray(backfill.screenplayBeats) ? backfill.screenplayBeats : [];
  const storyLayers = !row?.screenplay_only; // a screenplay-only project has no story layers to fill in
  const stuckBeats = beats.filter((beat) => isStuckBeat(beat, { now, stuckMs })).length;
  const missingDialogueBriefs = storyLayers && Array.isArray(backfill.plot) && Array.isArray(backfill.characterArc) && !backfill.characterDialogueBriefs;
  const missingSceneCards = storyLayers && beats.some(
    (beat) => (beat.status === "pending" || beat.status === "approved") && Array.isArray(beat.scenes) && beat.scenes.some((scene) => !scene.card)
  );
  return {
    stuckBeats, // free to repair: POST .../repair-stuck-beats
    missingDialogueBriefs, // uses AI: only when the owner presses "fill missing details"
    missingSceneCards, // uses AI: only when the owner presses "fill missing details"
    needsPaidFill: missingDialogueBriefs || missingSceneCards,
  };
}
