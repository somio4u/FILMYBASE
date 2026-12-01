// The AI Movie cinematic writing style (slugline per location, one shot per line with an English camera label, vivid sensory language, a closing beat).
// It applies ONLY to AI Movie and to a screenplay shared from AI Movie to Movie; the Movie module's own writers keep their style.
// No AI is called here: these tests read the prompts and run the pure helpers.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import pg from "pg";
import {
  SHOT_LABELS, shotLineOf, isShotLabelLine, splitActionLines, isCinematicAction, cinematicActionLines, normalizeShotLines, layoutCinematicElements,
  CINEMATIC_ACTION_STYLE_GUIDE, SHARED_FROM_AI_MOVIE_NOTE, withAiMovieWritingStyle, cinematicTranslationNote,
} from "../aiMovieWritingStyle.js";
import { isSharedFromAiMovie } from "../projectLinks.js";
import { withWritingStyle, ACTION_STYLE_GUIDE } from "../writingStyleGuide.js";
import { filmEpisodeFromAiMovie } from "../convertProject.js";

const src = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("camera labels are recognised at the start of a line, with a colon or a dash, in front of any language; speaker cues and plain text are not", () => {
  for (const label of ["ESTABLISHING DRONE SHOT", "WIDE SHOT", "MID SHOT", "MID CLOSE", "MID CLOSE UP", "CLOSE UP", "EXTREME CLOSE UP", "TRACKING SHOT", "DEEP FOCUS"]) {
    assert.ok(SHOT_LABELS.includes(label), `${label} is a known label`);
    assert.deepEqual(shotLineOf(`${label}: ଏକ ଧୂଳିଆ ଗ୍ରହ।`), { label, body: "ଏକ ଧୂଳିଆ ଗ୍ରହ।" });
  }
  assert.deepEqual(shotLineOf("EXTREME CLOSE UP - the flame shivers."), { label: "EXTREME CLOSE UP", body: "the flame shivers." });
  assert.deepEqual(shotLineOf("  CLOSE UP: ସେ ଚାହୁଁଛି।"), { label: "CLOSE UP", body: "ସେ ଚାହୁଁଛି।" });
  assert.deepEqual(shotLineOf("MID SHOT:"), { label: "MID SHOT", body: "" }, "a label alone on its line is a label");
  assert.equal(isShotLabelLine("MID SHOT:"), true);
  assert.equal(isShotLabelLine("MID SHOT"), true);
  assert.equal(isShotLabelLine("MID SHOT: with text"), false);
  assert.equal(shotLineOf("RAHUL: Come here."), null, "a speaker cue is not a camera label");
  assert.equal(shotLineOf("close up: lower case is not a label"), null);
  assert.equal(shotLineOf("WIDE SHOTS: not a label"), null);
  assert.equal(shotLineOf("The wide shot is ruined."), null);
  assert.equal(shotLineOf(""), null);
  assert.equal(shotLineOf(undefined), null);
});

test("an action text is split into one line per beat, and counted as cinematic only when it really has shot lines", () => {
  const text = "ESTABLISHING DRONE SHOT: a dusty mining planet.\n\nWIDE SHOT: a ship lands.\nA narrow iron room. Total dark.\n  \nCLOSE UP: a hand trembles.";
  assert.deepEqual(splitActionLines(text), ["ESTABLISHING DRONE SHOT: a dusty mining planet.", "WIDE SHOT: a ship lands.", "A narrow iron room. Total dark.", "CLOSE UP: a hand trembles."]);
  assert.equal(isCinematicAction(text), true);
  assert.equal(isCinematicAction("Rudra walks in.\nHe sits down."), false, "plain multi-line action is left exactly as it is");
  assert.equal(isCinematicAction("WIDE SHOT: one line only."), true);
  assert.equal(isCinematicAction(""), false);
});

test("THE LAYOUT: a camera label is always on a line of its own and its action is on the next line; text on the label's line is moved down; blank lines go; plain text is untouched", () => {
  assert.deepEqual(cinematicActionLines("ESTABLISHING DRONE SHOT: a dusty planet.\nWIDE SHOT: a ship lands.\n\nMID SHOT\nthe door opens.\nsmoke pours out.\nCLOSE UP:\na hand shakes.\nPITCH BLACK."), [
    "ESTABLISHING DRONE SHOT:", "a dusty planet.", "WIDE SHOT:", "a ship lands.", "MID SHOT:", "the door opens.", "smoke pours out.", "CLOSE UP:", "a hand shakes.", "PITCH BLACK.",
  ]);
  assert.equal(normalizeShotLines("WIDE SHOT: a ship lands."), "WIDE SHOT:\na ship lands.");
  assert.equal(normalizeShotLines("WIDE SHOT:\na ship lands."), "WIDE SHOT:\na ship lands.", "already laid out: unchanged");
  assert.equal(normalizeShotLines("Rudra walks in.\n\nHe sits."), "Rudra walks in.\n\nHe sits.", "no camera label: returned exactly as it is, blank lines included");
  assert.equal(cinematicActionLines("Rudra walks in."), null);
  // nothing can ride after a label: a line that has a label on it has nothing else on it
  for (const line of cinematicActionLines("MID SHOT: x\nCLOSE UP: y\nTRACKING SHOT: z")) assert.ok(!shotLineOf(line) || isShotLabelLine(line));
  const els = layoutCinematicElements([
    { type: "action", character: "", text: "WIDE SHOT: a ship lands.\nMID SHOT: the door opens." },
    { type: "dialogue", character: "RAHUL", text: "Come here." },
    { type: "action", character: "", text: "He runs." },
    { type: "transition", character: "", text: "CUT TO:" },
  ]);
  assert.deepEqual(els.map((e) => [e.type, e.text]), [["action", "WIDE SHOT:"], ["action", "a ship lands."], ["action", "MID SHOT:"], ["action", "the door opens."], ["dialogue", "Come here."], ["action", "He runs."], ["transition", "CUT TO:"]]);
  assert.equal(els[4].character, "RAHUL");
});

test("the style guide teaches the whole style, and neither copies the owner's sample nor is written in Odia", () => {
  const g = CINEMATIC_ACTION_STYLE_GUIDE;
  for (const must of [/ALWAYS on a line of its own/, /NEVER put any description on the label's own line/, /next line/i, /right after "CUT TO:"|after "CUT TO:"/, /one image per line/i, /no blank line/i, /ENGLISH CAPITALS|English capitals/, /ESTABLISHING DRONE SHOT/, /EXTREME CLOSE UP/, /PITCH BLACK/, /CUT TO/, /sensory|texture|sound|light/i, /simile|like paper|like a wall/i, /motif|same object|small object/i, /never (copy|reuse)/i, /slugline|scene heading/i, /Latin|English letters|English \(Latin\)/i]) {
    assert.match(g, must, String(must));
  }
  assert.doesNotMatch(g, /KRAULOKA|SHADOW-SOLDIER|CHILD|FATHER|MOTHER/, "none of the sample's names or story");
  // the example inside the guide follows the layout itself: every camera label is alone on its line
  for (const line of g.slice(g.indexOf("EXAMPLE OF THE SHAPE ONLY")).split("\n").slice(1)) if (shotLineOf(line)) assert.equal(isShotLabelLine(line), true, `label line has text on it: ${line}`);
  assert.doesNotMatch(g, /[଀-୿]/, "no Odia text copied into the prompt");
  assert.ok(g.length > 1500 && g.length < 9000, `a useful but bounded length (${g.length})`);
  // it replaces the old plain-words rule for AI Movie only
  assert.match(ACTION_STYLE_GUIDE, /No decoration, no poetry/, "the old guide is still what the Movie module uses");
  assert.doesNotMatch(g, /No decoration, no poetry/);
});

test("withAiMovieWritingStyle adds the easy dialogue guide and the cinematic action guide (not the old plain-action guide); the Movie module's helper is unchanged; the off switch turns both off", () => {
  const base = "BASE PROMPT";
  const ai = withAiMovieWritingStyle(base);
  assert.ok(ai.startsWith(base));
  assert.match(ai, /EASY-TO-UNDERSTAND DIALOGUE/);
  assert.match(ai, /CINEMATIC ACTION STYLE/);
  assert.doesNotMatch(ai, /No decoration, no poetry/);
  const film = withWritingStyle(base);
  assert.match(film, /No decoration, no poetry/);
  assert.doesNotMatch(film, /CINEMATIC ACTION STYLE/);
  process.env.WRITING_STYLE_GUIDE = "off";
  try { assert.equal(withAiMovieWritingStyle(base), base); assert.equal(withWritingStyle(base), base); } finally { delete process.env.WRITING_STYLE_GUIDE; }
});

test("every AI Movie writer uses the cinematic style and the Movie module's own screenplay writer does not", () => {
  const server = src("server.js");
  const sites = [...server.matchAll(/systemInstruction: withAiMovieWritingStyle\(([A-Z_]+)/g)].map((m) => m[1]);
  assert.deepEqual(sites.sort(), ["AI_MOVIE_SCENE_DIALOGUE_SYSTEM_PROMPT", "AI_MOVIE_SCENE_DIALOGUE_SYSTEM_PROMPT", "AI_MOVIE_SCREENPLAY_BEAT_EXPAND_SYSTEM_PROMPT", "AI_MOVIE_SCREENPLAY_SCENE_REVISE_SYSTEM_PROMPT"].sort());
  // the first-write of a beat chooses between two wordings of the same prompt (a short film is allowed one scene), and uses the same style
  assert.match(server, /systemInstruction: withAiMovieWritingStyle\(lengthNote\.includes\("SHORT FILM"\) \? AI_MOVIE_SCREENPLAY_BEAT_SYSTEM_PROMPT/);
  const plain = [...server.matchAll(/withWritingStyle\(/g)].length;
  assert.equal(plain, 1, "exactly one plain use is left: the Movie module's screenplay writer");
  assert.match(server, /return withWritingStyle\(`\$\{SCREENPLAY_BASE_PROMPT\}/);
});

const bil = (en, hi = en) => ({ en, hi });
const aiMovie = (scenes) => ({ screenplayBeats: [{ status: "approved", scenes }] });

test("sharing to Movie: a cinematic scene keeps every camera label on its own line with its action on the next line, in order, with its slugline and its closing transition", () => {
  const action = "ESTABLISHING DRONE SHOT: a dusty mining planet.\nWIDE SHOT:\na ship lands.\nCLOSE UP: a hand trembles.\nPITCH BLACK.";
  const episode = filmEpisodeFromAiMovie(aiMovie([{
    sceneHeading: bil("EXT. KRAULOKA MINING PLANET - NIGHT"), estimatedMinutes: 1,
    content: [{ type: "action", text: bil(action) }, { type: "transition", transition: "CUT TO:" }],
  }]), "en");
  const scene = episode.scenes[0];
  assert.equal(scene.heading, "EXT. KRAULOKA MINING PLANET - NIGHT");
  assert.equal(scene.intExt, "EXT");
  assert.deepEqual(scene.elements.map((e) => [e.type, e.text]), [
    ["action", "ESTABLISHING DRONE SHOT:"], ["action", "a dusty mining planet."], ["action", "WIDE SHOT:"], ["action", "a ship lands."], ["action", "CLOSE UP:"], ["action", "a hand trembles."], ["action", "PITCH BLACK."], ["transition", "CUT TO:"],
  ]);
  const legacy = filmEpisodeFromAiMovie(aiMovie([{ sceneHeading: bil("INT. ROOM - DAY"), estimatedMinutes: 1, action: bil("WIDE SHOT: a room.\nCLOSE UP: a lamp.") }]), "en");
  assert.deepEqual(legacy.scenes[0].elements.map((e) => e.text), ["WIDE SHOT:", "a room.", "CLOSE UP:", "a lamp."]);
});

test("sharing to Movie: plain action (no shot labels) is NOT split, so older projects convert exactly as before", () => {
  const plain = "Rudra walks in.\nHe sits down.";
  const episode = filmEpisodeFromAiMovie(aiMovie([{ sceneHeading: bil("INT. ROOM - DAY"), estimatedMinutes: 1, content: [{ type: "action", text: bil(plain) }] }]), "en");
  assert.deepEqual(episode.scenes[0].elements.map((e) => e.text), [plain]);
});

test("translation of a shared screenplay: shot lines keep their English label and their richness, in every target language; plain lines are not touched by the new note", () => {
  for (const lang of ["or", "hi", "en"]) {
    const note = cinematicTranslationNote(lang);
    assert.match(note, /English capitals/);
    assert.match(note, /colon/);
    assert.match(note, /one line in, one line out/i);
    assert.match(note, /line of its own/);
    assert.match(note, /vivid|sensory/i);
    assert.match(note, /never (simplify|shorten|flatten)|do not (simplify|shorten|flatten)/i);
    assert.match(note, /Latin|English letters/);
  }
  assert.match(cinematicTranslationNote("or"), /Odia script/);
  assert.match(cinematicTranslationNote("hi"), /Devanagari/);
  const server = src("server.js");
  assert.match(server, /import \{[^}]*cinematicTranslationNote[^}]*shotLineOf[^}]*\} from "\.\/aiMovieWritingStyle\.js"|import \{[^}]*shotLineOf[^}]*cinematicTranslationNote[^}]*\} from "\.\/aiMovieWritingStyle\.js"/);
  const fn = server.slice(server.indexOf("async function translateScreenplaySceneElements"), server.indexOf("async function translateScreenplaySceneElements") + 3200);
  assert.match(fn, /shotLineOf\(/);
  assert.match(fn, /isShotLabelLine\(el\.text\)\) return null/, "a camera label line is never sent to the translator");
  assert.match(fn, /cinematicTranslationNote\(targetLanguage\)/);
});

test("AI Movie scenes are stored in the layout whatever the model wrote (the normaliser runs on the action and on every action block)", () => {
  const server = src("server.js");
  assert.match(server, /const shotLayout = \(value\) => \(value \? \{ \.\.\.value, en: normalizeShotLines\(value\.en\), hi: normalizeShotLines\(value\.hi\) \} : value\);/);
  assert.match(server, /normalized\.action = shotLayout\(stripBilingual\(scene\.action\)\)/);
  assert.match(server, /block\?\.type === "action" \? \{ \.\.\.block, text: shotLayout\(block\.text\) \} : block/);
});

test("the Movie module's scene writer uses the cinematic style for a screenplay shared from AI Movie, on every manual path, and keeps its own style otherwise", () => {
  const server = src("server.js");
  assert.match(server, /function buildScreenplaySystemPrompt\(dialogueLanguage, cinematic = false\)/);
  assert.match(server, /if \(cinematic\) return withAiMovieWritingStyle\(`\$\{SCREENPLAY_BASE_PROMPT\}[^`]*\$\{SHARED_FROM_AI_MOVIE_NOTE\}`\);/);
  assert.match(server, /systemInstruction: buildScreenplaySystemPrompt\(dialogueLanguage, cinematic\)/);
  assert.match(server, /elements: cinematic \? layoutCinematicElements\(/, "the answer is laid out as one element per line");
  assert.equal((server.match(/await isSharedFromAiMovie\(db, sceneListId\)/g) ?? []).length, 3, "write a scene, revise a scene and the write-scenes job all check it");
  assert.match(SHARED_FROM_AI_MOVIE_NOTE, /OVERRIDES/);
  assert.match(SHARED_FROM_AI_MOVIE_NOTE, /ITS OWN action element/);
  assert.match(SHARED_FROM_AI_MOVIE_NOTE, /CUT TO/);
});

const db = new pg.Pool({ database: process.env.TEST_DB || "filmmaking_app_test", user: process.env.PGUSER || "root", host: process.env.PGHOST || "/var/run/postgresql" });
test.after(() => db.end());

test("a Movie project counts as shared from AI Movie when it is linked to an AI Movie, or is a draft in the same group as an AI Movie draft; an ordinary Movie does not", async () => {
  const { ensureAllProductionSchemas } = await import("../productionSchema.js");
  const { ensureDraftSchema, ensureDraftFor } = await import("../drafts.js");
  const { ensureProjectLinkSchema } = await import("../projectLinks.js");
  const film = async (title) => {
    const c = (await db.query("INSERT INTO concepts (concept_text, storylines, title) VALUES ('x','[]',$1) RETURNING id", [title])).rows[0].id;
    const d = (await db.query("INSERT INTO pitch_decks (concept_id, content, status) VALUES ($1,'{}','approved') RETURNING id", [c])).rows[0].id;
    const a = (await db.query("INSERT INTO three_act_structures (pitch_deck_id, content, status) VALUES ($1,'[]','locked') RETURNING id", [d])).rows[0].id;
    const b = (await db.query("INSERT INTO bit_sheets (three_act_structure_id, content, status) VALUES ($1,'{}','approved') RETURNING id", [a])).rows[0].id;
    const l = (await db.query("INSERT INTO scene_lists (bit_sheet_id, content, status) VALUES ($1,'{\"scenes\":[]}','approved') RETURNING id", [b])).rows[0].id;
    return { concept: c, list: l };
  };
  const ai = async () => (await db.query("INSERT INTO ai_movie_projects (title, pasted_text) VALUES ('[SH-TEST] ai','x') RETURNING id")).rows[0].id;
  await db.query("CREATE TABLE IF NOT EXISTS ai_movie_projects (id SERIAL PRIMARY KEY, title TEXT, pasted_text TEXT NOT NULL, detected_stage TEXT, backfill JSONB, assets JSONB, stage_status JSONB NOT NULL DEFAULT '{}', created_by INTEGER, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now())");
  await db.query("ALTER TABLE ai_movie_projects ADD COLUMN IF NOT EXISTS auto_production_job JSONB");
  assert.deepEqual(await ensureAllProductionSchemas(db), []);
  const need = (await db.query("SELECT to_regclass('concepts') AS a, to_regclass('pitch_decks') AS b, to_regclass('three_act_structures') AS c, to_regclass('bit_sheets') AS d, to_regclass('scene_lists') AS e")).rows[0];
  assert.ok(Object.values(need).every(Boolean), "the Movie tables exist in the test database (created by the other test files)");
  await ensureDraftSchema(db); await ensureProjectLinkSchema(db);
  try {
    const plain = await film("[SH-TEST] plain");
    assert.equal(await isSharedFromAiMovie(db, plain.list), false, "an ordinary Movie keeps its own style");
    const linked = await film("[SH-TEST] linked");
    await db.query("INSERT INTO project_links (film_concept_id, ai_movie_id, language) VALUES ($1,$2,'en')", [linked.concept, await ai()]);
    assert.equal(await isSharedFromAiMovie(db, linked.list), true, "a Movie linked to an AI Movie");
    const drafted = await film("[SH-TEST] drafted");
    const aiDraft = await ensureDraftFor(db, "ai_movie", await ai());
    await db.query("INSERT INTO project_drafts (group_id, module, project_ref, draft_number, kind, status) VALUES ($1,'film',$2,2,'numbered','working')", [aiDraft.group_id, drafted.concept]);
    assert.equal(await isSharedFromAiMovie(db, drafted.list), true, "a Movie draft saved next to an AI Movie draft (the Akhada case)");
    assert.equal(await isSharedFromAiMovie(db, 999999999), false, "an unknown scene list is simply not shared");
  } finally {
    await db.query("DELETE FROM concepts WHERE title LIKE '[SH-TEST]%'");
    await db.query("DELETE FROM ai_movie_projects WHERE title LIKE '[SH-TEST]%'");
  }
});
