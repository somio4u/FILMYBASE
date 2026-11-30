// Phase 2 (P2-2): the approval states, as a pure function. Inferred (legacy) approvals are told apart from recorded ones. SYNTHETIC data.
import test from "node:test";
import assert from "node:assert/strict";
import { approvalEntry, describeStageApprovals, legacyStageEntries, screenplayContentIdentity } from "../stageApprovals.js";

const beats = (text) => ({ screenplayBeats: [{ status: "approved", scenes: [{ sceneHeading: { en: "INT. A - DAY" }, action: { en: text } }] }] });

test("content identity: same screenplay -> same value; any scene text change -> different; statuses and key order do not matter; none without scenes", () => {
  const a = screenplayContentIdentity(beats("one"));
  assert.match(a, /^[a-f0-9]{32}$/);
  assert.equal(a, screenplayContentIdentity({ screenplayBeats: [{ scenes: [{ action: { en: "one" }, sceneHeading: { en: "INT. A - DAY" } }], status: "pending" }] }));
  assert.notEqual(a, screenplayContentIdentity(beats("two")));
  assert.equal(screenplayContentIdentity({ screenplayBeats: [] }), null);
  assert.equal(screenplayContentIdentity(null), null);
});

test("3. a legacy project (empty stage_status, content present) is INFERRED, never 'recorded'", () => {
  const { stageStatus, stageApprovals } = describeStageApprovals({ stage_status: {}, backfill: { ...beats("x"), story: { title: "t" } } });
  assert.equal(stageApprovals.screenplay.state, "inferred", "every beat approved by hand, no stage record: inferred");
  assert.equal(stageApprovals.story.state, "inferred");
  assert.equal(stageStatus.story.status, "approved", "old screens keep working: it still reads as approved...");
  assert.equal(stageStatus.story.inferred, true, "...but it is flagged as inferred");
  assert.equal(stageStatus.screenplay, undefined, "the keys old screens see are exactly what they always were (no new 'screenplay' key appears)");
});

test("beats approved automatically by 'write the whole screenplay' (or not all approved) are NOT an inferred approval", () => {
  const b = (beats) => describeStageApprovals({ stage_status: {}, backfill: { screenplayBeats: beats } }).stageApprovals.screenplay.state;
  const sc = [{ sceneHeading: { en: "INT. A - DAY" }, action: { en: "x" } }];
  assert.equal(b([{ status: "approved", scenes: sc }]), "inferred");
  assert.equal(b([{ status: "approved", autoApproved: true, scenes: sc }]), "pending");
  assert.equal(b([{ status: "approved", scenes: sc }, { status: "pending", scenes: sc }]), "pending");
  assert.equal(b([]), "not_started");
});

test("old projects: writing a stage record must not turn the OTHER stages into 'not started'", () => {
  const backfill = { story: { t: 1 }, synopsis: { t: 1 }, ...beats("x") };
  const legacy = legacyStageEntries(backfill);
  assert.deepEqual(Object.keys(legacy).sort(), ["story", "synopsis"]);
  const merged = { ...legacy, screenplay: approvalEntry({ user: { id: 1 } }) };
  const d = describeStageApprovals({ stage_status: merged, backfill });
  assert.equal(d.stageStatus.story.status, "approved", "still looks approved to old screens"); assert.equal(d.stageStatus.story.inferred, true);
  assert.equal(d.stageApprovals.story.state, "inferred", "but it is never counted as a real approval");
  assert.equal(d.stageApprovals.screenplay.state, "recorded");
});

test("recorded approvals keep their approver and time; legacy recorded ones have none and are NOT invented", () => {
  const entry = approvalEntry({ user: { id: 3, name: "Dir" }, screenplayVersion: 2, contentIdentity: "abc", via: "approve", now: new Date("2026-01-02T03:04:05Z") });
  assert.deepEqual(entry, { status: "approved", feedback: null, approvedBy: { id: 3, name: "Dir" }, approvedAt: "2026-01-02T03:04:05.000Z", screenplayVersion: 2, contentIdentity: "abc", via: "approve" });
  const rec = describeStageApprovals({ stage_status: { screenplay: entry }, backfill: {} }).stageApprovals.screenplay;
  assert.equal(rec.state, "recorded"); assert.equal(rec.approvedBy.id, 3); assert.equal(rec.screenplayVersion, 2);
  const legacy = describeStageApprovals({ stage_status: { screenplay: { status: "approved", feedback: null } }, backfill: {} }).stageApprovals.screenplay;
  assert.equal(legacy.state, "recorded"); assert.equal(legacy.approvedBy, undefined, "no fabricated approver"); assert.equal(legacy.approvedAt, undefined);
  assert.equal(approvalEntry({ user: null }).approvedBy, undefined);
});

test("pending, rejected (changes requested), error, not started", () => {
  const d = (ss) => describeStageApprovals({ stage_status: ss, backfill: {} }).stageApprovals;
  assert.equal(d({ screenplay: { status: "pending", feedback: null } }).screenplay.state, "pending");
  const r = d({ screenplay: { status: "pending", feedback: "make it shorter" } }).screenplay;
  assert.equal(r.state, "rejected"); assert.equal(r.feedback, "make it shorter");
  assert.equal(d({ screenplay: { status: "error", feedback: "boom" } }).screenplay.state, "error");
  assert.equal(d({ story: { status: "approved" } }).screenplay.state, "not_started");
});

test("stale: an approval recorded for other screenplay content; one without identity can never be called stale", () => {
  const id = screenplayContentIdentity(beats("v1"));
  const entry = approvalEntry({ user: { id: 1 }, contentIdentity: id });
  assert.equal(describeStageApprovals({ stage_status: { screenplay: entry }, backfill: beats("v1") }).stageApprovals.screenplay.state, "recorded");
  assert.equal(describeStageApprovals({ stage_status: { screenplay: entry }, backfill: beats("v2") }).stageApprovals.screenplay.state, "stale");
  assert.equal(describeStageApprovals({ stage_status: { screenplay: { status: "approved" } }, backfill: beats("v2") }).stageApprovals.screenplay.state, "recorded", "unchanged legacy screenplays are not forced to re-review");
});

test("a copied (inherited) approval is flagged as inherited, never as a new approval event", () => {
  const entry = { ...approvalEntry({ user: { id: 1 } }), inherited: true, inheritedFrom: { projectId: 5 } };
  const s = describeStageApprovals({ stage_status: { screenplay: entry }, backfill: {} }).stageApprovals.screenplay;
  assert.equal(s.state, "recorded"); assert.equal(s.inherited, true);
});
