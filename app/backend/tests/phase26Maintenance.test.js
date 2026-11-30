// Phase 2.6 (R1): opening a Story Studio project must only REPORT what is missing. It never starts AI or saves anything.
import test from "node:test";
import assert from "node:assert/strict";
import { describeMaintenance, isStuckBeat, reviveStuckBeats } from "../aiMovieMaintenance.js";

const NOW = Date.UTC(2026, 0, 1, 12, 0, 0);
const STUCK_MS = 10 * 60 * 1000;
const opts = { now: NOW, stuckMs: STUCK_MS };
const old = new Date(NOW - 30 * 60 * 1000).toISOString();
const fresh = new Date(NOW - 60 * 1000).toISOString();

test("a beat generating for longer than the limit (or with no start time) is stuck; a fresh one is not", () => {
  assert.equal(isStuckBeat({ status: "generating", generatingSince: old }, opts), true);
  assert.equal(isStuckBeat({ status: "generating" }, opts), true);
  assert.equal(isStuckBeat({ status: "generating", generatingSince: fresh }, opts), false);
  assert.equal(isStuckBeat({ status: "pending", generatingSince: old }, opts), false);
});

test("reviveStuckBeats is pure: it returns a new list and leaves the input alone", () => {
  const beats = [{ status: "approved", scenes: [{}] }, { status: "generating", generatingSince: old }];
  const frozen = JSON.stringify(beats);
  const { beats: next, revived } = reviveStuckBeats(beats, opts);
  assert.equal(revived, 1);
  assert.deepEqual(next[1], { scenes: null, status: "not_started", feedback: null });
  assert.equal(JSON.stringify(beats), frozen);
  const again = reviveStuckBeats([{ status: "approved" }], opts);
  assert.equal(again.revived, 0);
});

test("describeMaintenance reports stuck beats, missing briefs and missing scene cards without touching the row", () => {
  const row = {
    screenplay_only: false,
    backfill: {
      plot: [{}], characterArc: [{}],
      screenplayBeats: [{ status: "pending", scenes: [{ card: { purpose: "both" } }, {}] }, { status: "generating", generatingSince: old }],
    },
  };
  const frozen = JSON.stringify(row);
  const m = describeMaintenance(row, opts);
  assert.deepEqual(m, { stuckBeats: 1, missingDialogueBriefs: true, missingSceneCards: true, needsPaidFill: true });
  assert.equal(JSON.stringify(row), frozen);
});

test("a complete project, and a screenplay-only project, need nothing paid", () => {
  const complete = { screenplay_only: false, backfill: { plot: [{}], characterArc: [{}], characterDialogueBriefs: {}, screenplayBeats: [{ status: "approved", scenes: [{ card: {} }] }] } };
  assert.deepEqual(describeMaintenance(complete, opts), { stuckBeats: 0, missingDialogueBriefs: false, missingSceneCards: false, needsPaidFill: false });
  const only = { screenplay_only: true, backfill: { plot: [{}], characterArc: [{}], screenplayBeats: [{ status: "pending", scenes: [{}] }] } };
  assert.equal(describeMaintenance(only, opts).needsPaidFill, false);
  assert.equal(describeMaintenance({ backfill: null }, opts).needsPaidFill, false);
});
