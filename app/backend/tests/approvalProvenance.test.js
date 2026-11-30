// Phase 2.5 (Task 4): WHO or WHAT approved. An AI agent acting for a person must never be recorded as that person's own click; a header sent by
// a browser must never be able to claim agent (or human) status; old records must not be given invented approvers. SYNTHETIC data only.
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { approvalEntry, describeStageApprovals, evaluateScreenplayApproval, screenplayContentIdentity, stageWrite, legacyStageEntries } from "../stageApprovals.js";
import { createInternalCalls, provenanceOf } from "../internalCalls.js";
import { createScreenplayApproval } from "../screenplayApproval.js";
import { planApproveAll } from "../aiMovieWriteAll.js";
import { makeDb, setupSchema, makeProject, scenesOf, cleanup, stageOf, blockNetwork } from "./phase2Fixtures.js";

const db = makeDb();
const person = { id: 7, name: "Test Director" };
const now = new Date("2026-03-04T05:06:07Z");
const beats = (text) => ({ screenplayBeats: [{ status: "approved", scenes: [{ sceneHeading: { en: "INT. A - DAY" }, action: { en: text } }] }] });
const row = (entry, backfill = {}) => ({ stage_status: { screenplay: entry }, backfill });
let net;
test.before(async () => { await setupSchema(db); await cleanup(db); });
test.beforeEach(() => { net = blockNetwork(); });
test.afterEach(() => net.restore());
test.after(async () => { await cleanup(db); await db.end(); });

test("each kind of approval is recorded as what it is, with additive fields only (status stays 'approved' so every existing reader keeps working)", () => {
  const human = approvalEntry({ user: person, now });
  assert.deepEqual([human.status, human.via, human.approvedBy.id], ["approved", "approve", 7]);
  const agent = approvalEntry({ user: person, provenance: { kind: "agent", initiator: "draft_agent" }, now });
  assert.equal(agent.status, "approved"); assert.equal(agent.via, "agent"); assert.equal(agent.initiator, "draft_agent");
  assert.equal(agent.approvedBy, undefined, "an agent approval is NEVER recorded as the person's own approval");
  assert.deepEqual(agent.onBehalfOf, { id: 7, name: "Test Director" });
  const system = approvalEntry({ provenance: { kind: "system", source: "convert" }, now });
  assert.deepEqual([system.via, system.source, system.approvedBy], ["system", "convert", undefined]);
  const imported = approvalEntry({ provenance: { kind: "trusted_import", source: "upload" }, now });
  assert.deepEqual([imported.via, imported.source, imported.approvedBy], ["trusted_import", "upload", undefined]);
  assert.equal(approvalEntry({ user: person, via: "confirmation", now }).via, "confirmation");
  assert.equal(approvalEntry({ provenance: { kind: "agent", initiator: "auto_production" }, now }).onBehalfOf, undefined, "no person known: none invented");
});

test("provenance and a human-readable label for every approval type (never inventing an approver)", () => {
  const p = (entry, bf) => describeStageApprovals(row(entry, bf)).stageApprovals.screenplay;
  assert.equal(p(approvalEntry({ user: person, now })).provenance, "human");
  assert.match(p(approvalEntry({ user: person, now })).label, /Approved by Test Director on 2026-03-04/);
  assert.equal(p(approvalEntry({ user: person, via: "confirmation", now })).provenance, "confirmed_human");
  assert.match(p(approvalEntry({ user: person, via: "confirmation", now })).label, /Confirmed by Test Director/);
  const agent = p(approvalEntry({ user: person, provenance: { kind: "agent", initiator: "draft_agent" }, now }));
  assert.equal(agent.provenance, "agent"); assert.match(agent.label, /Auto Screenplay Agent.*on behalf of Test Director/);
  assert.match(p(approvalEntry({ user: person, provenance: { kind: "agent", initiator: "auto_production" }, now })).label, /Auto Production/);
  assert.equal(p(approvalEntry({ provenance: { kind: "system", source: "convert" }, now })).provenance, "system");
  assert.match(p(approvalEntry({ provenance: { kind: "system", source: "convert" }, now })).label, /system.*convert/i);
  assert.equal(p(approvalEntry({ provenance: { kind: "trusted_import", source: "upload" }, now })).provenance, "trusted_import");
  const legacy = p({ status: "approved", feedback: null });
  assert.equal(legacy.provenance, "legacy_recorded"); assert.equal(legacy.approvedBy, undefined); assert.match(legacy.label, /before approvals were recorded.*unknown/i);
  const inherited = p({ ...approvalEntry({ user: person, now }), inherited: true, inheritedFrom: { projectId: 3 } });
  assert.equal(inherited.provenance, "inherited"); assert.match(inherited.label, /Copied from the original project.*Approved by Test Director/);
  assert.equal(p(undefined, beats("x")).provenance, "inferred");
  assert.equal(describeStageApprovals({ stage_status: {}, backfill: beats("x") }).stageApprovals.screenplay.provenance, "inferred");
  assert.match(describeStageApprovals({ stage_status: {}, backfill: beats("x") }).stageApprovals.screenplay.label, /Assumed approved/);
  const id = screenplayContentIdentity(beats("v1"));
  const stale = p(approvalEntry({ user: person, contentIdentity: id, now }), beats("v2"));
  assert.equal(stale.state, "stale"); assert.match(stale.label, /Changed since/);
  assert.equal(p({ status: "approved", via: "from_the_future" }).provenance, "unknown");
});

test("shared approval evaluation: which approvals may authorise what", () => {
  const ev = (entry, bf = {}, ss) => evaluateScreenplayApproval({ stage_status: ss ?? { screenplay: entry }, backfill: bf });
  const id = screenplayContentIdentity(beats("v1"));
  const ok = (e, bf) => ev(e, bf).satisfies;
  for (const e of [approvalEntry({ user: person, contentIdentity: id }), approvalEntry({ user: person, via: "confirmation", contentIdentity: id }),
    approvalEntry({ user: person, provenance: { kind: "agent", initiator: "draft_agent" }, contentIdentity: id }), approvalEntry({ provenance: { kind: "system", source: "creation" }, contentIdentity: id }),
    approvalEntry({ provenance: { kind: "trusted_import", source: "upload" }, contentIdentity: id }), { status: "approved", feedback: null }, { ...approvalEntry({ user: person, contentIdentity: id }), inherited: true }]) {
    const s = ok(e, beats("v1"));
    assert.deepEqual([s.legacyGuards, s.production, s.destructiveSync], [true, true, true], JSON.stringify(e));
  }
  // inferred: the old guards never accepted it (status absent); nor may the new ones
  const inferred = ev(undefined, beats("x"), {});
  assert.deepEqual([inferred.satisfies.legacyGuards, inferred.satisfies.production, inferred.satisfies.destructiveSync], [false, false, false]);
  // stale: the OLD guards (status only) still pass it; the destructive/production purposes do not
  const stale = ok(approvalEntry({ user: person, contentIdentity: id }), beats("v2"));
  assert.deepEqual([stale.legacyGuards, stale.production, stale.destructiveSync], [true, false, false]);
  for (const e of [{ status: "pending", feedback: null }, { status: "pending", feedback: "shorter" }, { status: "error", feedback: "x" }]) {
    const s = ok(e); assert.deepEqual([s.legacyGuards, s.production, s.destructiveSync], [false, false, false]);
  }
  const unknown = ok({ status: "approved", via: "from_the_future" });
  assert.deepEqual([unknown.legacyGuards, unknown.production, unknown.destructiveSync], [true, false, false], "an unrecognised new kind of record does not authorise production work");
  assert.match(ev({ status: "pending" }).reason, /not approved/i);
});

test("9. the approval routes' code path records an agent's approval as an agent's, and a human click as a human's", async () => {
  const mk = () => createScreenplayApproval({
    db, saveBackfillField: (id, key, content) => db.query("UPDATE ai_movie_projects SET backfill = jsonb_set(COALESCE(backfill,'{}'::jsonb), ARRAY[$2], $3::jsonb) WHERE id = $1", [id, key, JSON.stringify(content)]),
    fillBuffer() {}, refreshAssetsInBackground() {}, extractAssets: async () => ({ characters: [], properties: [], environments: [], otherAssets: [] }),
    flattenForExtraction: () => "", getReferenceText: async () => "", syncProductionQuietly() {}, planApproveAll, log: { error() {} },
  });
  const a = await makeProject(db, { name: "agent approves", stage: {}, beats: [{ status: "pending", scenes: scenesOf(2) }] });
  await mk().approveWhole(a, { actor: person, provenance: { kind: "agent", initiator: "draft_agent" } });
  const sa = (await stageOf(db, a)).screenplay;
  assert.equal(sa.via, "agent"); assert.equal(sa.initiator, "draft_agent"); assert.equal(sa.approvedBy, undefined); assert.equal(sa.onBehalfOf.id, 7);
  const h = await makeProject(db, { name: "human approves", stage: {}, beats: [{ status: "pending", scenes: scenesOf(2) }] });
  await mk().approveBeat(h, 0, { actor: person, provenance: { kind: "human" } });
  const sh = (await stageOf(db, h)).screenplay;
  assert.equal(sh.via, "approve"); assert.equal(sh.approvedBy.id, 7); assert.equal(sh.initiator, undefined);
  assert.deepEqual(net.calls, [], "no network");
});

test("10. a header sent by a client cannot fabricate agent provenance; only the server's own secret can", async () => {
  net.restore(); // this test talks to a local test server on purpose
  const internal = createInternalCalls({ secret: "k".repeat(64) });
  const app = express();
  app.use((req, res, next) => { req.internalCall = internal.verify(req); next(); });
  app.get("/who", (req, res) => res.json(provenanceOf(req)));
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  try {
    const ask = async (headers) => (await (await fetch(`http://127.0.0.1:${server.address().port}/who`, { headers })).json());
    assert.deepEqual(await ask({}), { kind: "human" });
    assert.deepEqual(await ask({ "X-Initiated-By": "draft_agent" }), { kind: "human" }, "the label alone");
    assert.deepEqual(await ask({ "X-Initiated-By": "draft_agent", "X-Internal-Call": "wrong".padEnd(64, "x") }), { kind: "human" }, "a wrong secret");
    assert.deepEqual(await ask({ "X-Initiated-By": "admin", "X-Internal-Call": "k".repeat(64) }), { kind: "human" }, "right secret but not a known worker");
    assert.deepEqual(await ask({ "X-Approved-By": "someone", "X-Provenance": "human", "X-Agent": "true" }), { kind: "human" });
    assert.deepEqual(await ask(internal.headers("auto_production")), { kind: "agent", initiator: "auto_production" });
    assert.deepEqual(await ask(internal.headers("draft_agent")), { kind: "agent", initiator: "draft_agent" });
  } finally { server.close(); }
});

test("history is preserved: legacy records stay exactly as they were and gain no approver", () => {
  const stored = { status: "approved", feedback: null };
  const out = describeStageApprovals({ stage_status: { screenplay: stored, story: { status: "approved", feedback: null } }, backfill: {} });
  assert.deepEqual(out.stageStatus.screenplay, stored, "the stored record is passed through untouched");
  assert.equal(out.stageApprovals.screenplay.approvedBy, undefined); assert.equal(out.stageApprovals.screenplay.approvedAt, undefined);
});

test("6. recording an approval in an empty stage record keeps the old 'everything approved' look of the other stages", () => {
  const backfill = { story: { t: 1 }, synopsis: { t: 1 }, ...beats("x") };
  const merged = stageWrite({}, backfill, { screenplay: approvalEntry({ user: person, now }) });
  assert.deepEqual(Object.keys(merged).sort(), ["screenplay", "story", "synopsis"]);
  assert.equal(describeStageApprovals({ stage_status: merged, backfill }).stageStatus.story.status, "approved", "other stages still look approved on screen");
  assert.equal(describeStageApprovals({ stage_status: merged, backfill }).stageApprovals.story.state, "inferred", "but are never counted as real approvals");
  const again = stageWrite({ story: { status: "approved", feedback: null } }, backfill, { screenplay: approvalEntry({ user: person, now }) });
  assert.deepEqual(Object.keys(again).sort(), ["screenplay", "story"], "a non-empty record gets no placeholders added");
  assert.deepEqual(Object.keys(legacyStageEntries(backfill)).sort(), ["story", "synopsis"]);
});
