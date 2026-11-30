// Shared SYNTHETIC fixtures for the Phase 2 tests (screenplay approval / production preparation). No real project content.
import pg from "pg";
import { ensureAllProductionSchemas } from "../productionSchema.js";

export const TITLE = "[P2-TEST]";
// Fake secret-shaped strings for the sanitiser tests, assembled at run time so no key- or password-shaped literal sits in the repository.
export const FAKE = {
  dsn: ["postgres", "://app:hunter2@host.example.test/db"].join(""),
  dsn2: ["postgres", "://user:topsecret@db.example.test:5432/x"].join(""),
  key: ["AI", "zaSy", "A".repeat(33)].join(""),
  skKey: ["s", "k-", "abcdefghijklmnopqrstuvwxyz"].join(""),
};
export const makeDb = () => new pg.Pool({ database: process.env.TEST_DB || "filmmaking_app_test", user: process.env.PGUSER || "root", host: process.env.PGHOST || "/var/run/postgresql" });

export async function setupSchema(db) {
  await db.query(`CREATE TABLE IF NOT EXISTS ai_movie_projects (
    id SERIAL PRIMARY KEY, title TEXT, pasted_text TEXT NOT NULL, detected_stage TEXT, backfill JSONB, assets JSONB,
    stage_status JSONB NOT NULL DEFAULT '{}', created_by INTEGER, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await db.query("ALTER TABLE ai_movie_projects ADD COLUMN IF NOT EXISTS auto_production_job JSONB");
  await db.query("ALTER TABLE ai_movie_projects ADD COLUMN IF NOT EXISTS screenplay_only BOOLEAN NOT NULL DEFAULT false");
  const failures = await ensureAllProductionSchemas(db);
  if (failures.length) throw new Error("schema setup failed");
}

const bil = (en) => ({ en, hi: en });
export const scene = (heading, action, speaker = null) => ({
  sceneHeading: bil(heading), action: bil(action), estimatedMinutes: 1,
  ...(speaker ? { content: [{ type: "action", text: bil(action) }, { type: "dialogue", character: speaker, line: bil("Synthetic line.") }] } : {}),
});
export const scenesOf = (n, prefix = "ROOM") => Array.from({ length: n }, (_, i) => scene(`INT. ${prefix} ${i + 1} - DAY`, `Synthetic action ${i + 1}.`, i % 2 ? "ASHA" : "BIKRAM"));

// beats: array of { status, scenes }; stage: stage_status object (default: explicitly approved, no approver, like an old project)
export async function makeProject(db, { name = "p", beats, stage = { screenplay: { status: "approved", feedback: null } }, job = null, assets = null } = {}) {
  const backfill = { screenplayBeats: beats ?? [{ status: "approved", scenes: scenesOf(3) }] };
  return (await db.query(
    "INSERT INTO ai_movie_projects (title, pasted_text, backfill, stage_status, auto_production_job, assets) VALUES ($1,'synthetic idea',$2,$3,$4,$5) RETURNING id",
    [`${TITLE} ${name}`, JSON.stringify(backfill), JSON.stringify(stage), job ? JSON.stringify(job) : null, assets ? JSON.stringify(assets) : null]
  )).rows[0].id;
}
export const cleanup = (db) => db.query("DELETE FROM ai_movie_projects WHERE title LIKE $1", [`${TITLE}%`]);

export async function counts(db, pid) {
  const n = async (sql) => (await db.query(sql, [pid])).rows[0].n;
  return {
    scenes: await n("SELECT count(*)::int AS n FROM production_scenes WHERE project_id = $1"),
    elements: await n("SELECT count(*)::int AS n FROM production_scene_elements WHERE project_id = $1"),
    shots: await n("SELECT count(*)::int AS n FROM production_shots WHERE project_id = $1"),
    versions: await n("SELECT count(*)::int AS n FROM production_screenplay_versions WHERE project_id = $1"),
    blueprints: await n("SELECT count(*)::int AS n FROM production_blueprints WHERE project_id = $1"),
    generations: await n("SELECT count(*)::int AS n FROM production_generations WHERE project_id = $1"),
    assets: await n("SELECT count(*)::int AS n FROM production_assets WHERE project_id = $1"),
    audit: await n("SELECT count(*)::int AS n FROM production_audit_events WHERE project_id = $1"),
  };
}
// Every production row of a project, as one comparable string (to prove "nothing changed").
export async function productionSnapshot(db, pid) {
  const parts = [];
  for (const t of ["production_scenes", "production_scene_elements", "production_shots", "production_assets", "production_generations", "production_screenplay_versions", "production_blueprints", "production_audit_events"]) {
    parts.push(t, JSON.stringify((await db.query(`SELECT * FROM ${t} WHERE project_id = $1 ORDER BY id`, [pid])).rows));
  }
  return parts.join("|");
}
export const stageOf = async (db, pid) => (await db.query("SELECT stage_status FROM ai_movie_projects WHERE id = $1", [pid])).rows[0].stage_status;

// Any attempt to reach a network (a paid AI call) during a test is a failure.
export function blockNetwork() {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (...a) => { calls.push(String(a[0])); throw new Error("NETWORK BLOCKED IN TEST"); };
  return { calls, restore: () => { globalThis.fetch = real; } };
}

// ---- Phase 2.5: downstream production data (what a destructive re-read must never destroy) ----
// Prepares production for a project (real code path) and returns its scene rows.
export async function prepared(db, pid) {
  const { prepareProduction } = await import("../productionPreparation.js");
  const r = await prepareProduction(db, pid, { actorUserId: 1 });
  if (!["prepared", "already_prepared"].includes(r.status)) throw new Error(`fixture could not prepare production: ${r.status}`);
  return (await db.query("SELECT * FROM production_scenes WHERE project_id = $1 ORDER BY order_index", [pid])).rows;
}
// A shot on the scene, linked to its first dialogue line, with an APPROVED voice and a prompt for that line.
export async function addDownstream(db, pid, sceneId) {
  const element = (await db.query("SELECT id FROM production_scene_elements WHERE scene_id = $1 AND kind = 'dialogue' ORDER BY order_index LIMIT 1", [sceneId])).rows[0].id;
  const code = `SH${String((await db.query("SELECT count(*)::int AS n FROM production_shots WHERE project_id = $1", [pid])).rows[0].n + 1).padStart(3, "0")}`;
  const shot = (await db.query("INSERT INTO production_shots (project_id, scene_id, code, order_index, description, shot_status) VALUES ($1,$2,$3,0,'synthetic shot','approved') RETURNING id", [pid, sceneId, code])).rows[0].id;
  await db.query("INSERT INTO production_shot_dialogue (shot_id, element_id) VALUES ($1,$2)", [shot, element]);
  const voice = (await db.query("INSERT INTO production_generations (project_id, kind, element_id, version, prompt, status, review, cost_usd) VALUES ($1,'audio',$2,1,'synthetic voice prompt','ready','approved',0.01) RETURNING id", [pid, element])).rows[0].id;
  const prompt = (await db.query("INSERT INTO production_prompts (project_id, purpose, element_id, version, status, text) VALUES ($1,'audio',$2,1,'current','synthetic prompt text') RETURNING id", [pid, element])).rows[0].id;
  return { element, shot, voice, prompt };
}
// Edit the dialogue line of scene n (0-based, beat 0) in the stored screenplay
export const editLine = (db, pid, sceneIndex, text) => db.query("UPDATE ai_movie_projects SET backfill = jsonb_set(backfill, ARRAY['screenplayBeats','0','scenes',$2,'content','1','line','en'], to_jsonb($3::text)) WHERE id = $1", [pid, String(sceneIndex), text]);
export const appendScene = (db, pid, heading = "INT. NEW PLACE - NIGHT") => db.query("UPDATE ai_movie_projects SET backfill = jsonb_set(backfill, '{screenplayBeats,0,scenes}', (backfill->'screenplayBeats'->0->'scenes') || $2::jsonb) WHERE id = $1", [pid, JSON.stringify([{ sceneHeading: { en: heading, hi: heading }, action: { en: "Synthetic new action.", hi: "Synthetic new action." }, estimatedMinutes: 1 }])]);
