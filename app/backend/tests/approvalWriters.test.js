// Phase 2.5 (Task 4): the places that write a screenplay approval without a person's click now say what they are (system / trusted import),
// instead of looking like a human approval. REAL Postgres, SYNTHETIC data.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import pg from "pg";
import { aiMovieToFilm, filmToAiMovie } from "../convertProject.js";
import { createDraftFromScreenplay } from "../draftFromScreenplay.js";
import { ensureDraftFor } from "../drafts.js";
import { describeStageApprovals, screenplayContentIdentity } from "../stageApprovals.js";
import { setupSchema } from "./phase2Fixtures.js";

const db = new pg.Pool({ database: process.env.TEST_DB || "filmmaking_app_test", user: process.env.PGUSER || "root", host: process.env.PGHOST || "/var/run/postgresql" });
const J = JSON.stringify;
const both = (t) => ({ en: t, hi: t });
const scene = (n) => ({ sceneHeading: both(`INT. ROOM ${n} - DAY`), estimatedMinutes: 2, content: [{ type: "action", text: both(`Synthetic action ${n}.`) }, { type: "dialogue", character: "ASHA", line: both(`Synthetic line ${n}.`) }] });
const made = { ai: [], concepts: [] };
let parent;
const stage = async (id) => (await db.query("SELECT stage_status, backfill FROM ai_movie_projects WHERE id = $1", [id])).rows[0];

test.before(async () => {
  await setupSchema(db);
  await db.query("CREATE TABLE IF NOT EXISTS ai_movie_reference_files (id SERIAL PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES ai_movie_projects(id) ON DELETE CASCADE, category TEXT NOT NULL DEFAULT 'other', label TEXT, content TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now())");
  await db.query("DELETE FROM ai_movie_projects WHERE title LIKE '[WRITERS-TEST]%'");
  const backfill = { story: { title: both("Synthetic") }, synopsis: { en: "A synthetic story.", hi: "A synthetic story." }, characterArc: [{ name: "Asha" }], plot: [{ title: both("B1"), runtimeMinutes: 4 }, { title: both("B2"), runtimeMinutes: 4 }],
    screenplayBeats: [{ status: "approved", scenes: [scene(1), scene(2)] }, { status: "approved", scenes: [scene(3), scene(4)] }] };
  parent = (await db.query("INSERT INTO ai_movie_projects (title, pasted_text, backfill, stage_status) VALUES ('[WRITERS-TEST] parent','x',$1,$2) RETURNING id", [J(backfill), J({ story: { status: "approved", feedback: null, approvedBy: { id: 9, name: "Original" }, via: "approve" }, screenplay: { status: "approved", feedback: null, approvedBy: { id: 9, name: "Original" }, via: "approve" } })])).rows[0].id;
  made.ai.push(parent);
});
test.after(async () => {
  await db.query("DELETE FROM ai_movie_projects WHERE title LIKE '[WRITERS-TEST]%' OR id = ANY($1)", [made.ai]);
  await db.query("DELETE FROM concepts WHERE id = ANY($1)", [made.concepts]);
  await db.end();
});

test("converting a Movie to an AI Movie records a SYSTEM approval (never a person's), with the content identity", async () => {
  const film = await aiMovieToFilm(db, parent, { language: "en" });
  made.concepts.push(film.projectRef);
  const out = await filmToAiMovie(db, film.projectRef, { actorUserId: null });
  made.ai.push(out.projectRef);
  const row = await stage(out.projectRef);
  const s = row.stage_status.screenplay;
  assert.equal(s.status, "approved"); assert.equal(s.via, "system"); assert.equal(s.source, "convert");
  assert.equal(s.approvedBy, undefined, "the person who pressed Convert did not approve the screenplay");
  assert.equal(s.contentIdentity, screenplayContentIdentity(row.backfill));
  const view = describeStageApprovals(row).stageApprovals.screenplay;
  assert.deepEqual([view.state, view.provenance], ["recorded", "system"]); assert.match(view.label, /system.*converted/i);
});

test("a draft made from an uploaded final screenplay records a TRUSTED IMPORT; older approvals copied into it stay marked as inherited", async () => {
  const d1 = await ensureDraftFor(db, "ai_movie", parent);
  const uploaded = [1, 2, 3, 4].map((n) => ({ ...scene(n + 10), estimatedMinutes: 2 }));
  const { draft } = await createDraftFromScreenplay(db, { parentDraftId: d1.id, scenes: uploaded, filename: "final.pdf", actorUserId: null });
  made.ai.push(draft.project_ref);
  const row = await stage(draft.project_ref);
  const s = row.stage_status.screenplay;
  assert.equal(s.via, "trusted_import"); assert.equal(s.source, "draft_from_screenplay"); assert.equal(s.approvedBy, undefined); assert.equal(s.inherited, undefined, "this approval is the import's own, not copied");
  assert.equal(s.contentIdentity, screenplayContentIdentity(row.backfill));
  assert.equal(row.stage_status.story.inherited, true, "the copied story approval is still marked inherited"); assert.equal(row.stage_status.story.approvedBy.id, 9, "and keeps its original approver");
});

test("no writer in the application stores a bare 'approved' stage record any more (they all say what they are)", () => {
  for (const file of ["server.js", "convertProject.js", "draftFromScreenplay.js", "screenplayApproval.js", "productionPreparation.js"]) {
    const src = fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    const bare = src.match(/\{ status: "approved", feedback: null \}/g) ?? [];
    // the only allowed one is the legacy placeholder helper, which lives in stageApprovals.js (not scanned here)
    assert.equal(bare.length, 0, `${file} still writes a bare approved record`);
  }
});

test("every approval route records who is behind the request through the trusted server-side check, never a client header", () => {
  const src = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
  assert.ok((src.match(/provenanceOf\(req\)/g) ?? []).length >= 3, "approve-all, approve-beat and the generic stage route");
  assert.doesNotMatch(src, /req\.(get|header)\(["']x-initiated-by["']\)|req\.headers\[["']x-initiated-by["']\]/i, "no route reads the initiator header directly");
  assert.match(src, /internalCalls\.headers\("auto_production"\)/); assert.match(src, /internalCalls\.headers\("draft_agent"\)/);
});
