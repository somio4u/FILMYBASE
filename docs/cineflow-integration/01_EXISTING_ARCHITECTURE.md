# 01 — Existing Architecture (as verified in code)

> **Director review (Phase 1):** decisions, corrections and terminology are recorded in `18_DIRECTOR_DECISIONS.md`, which wins on any conflict. Contracts remain DRAFT, conditionally approved, not frozen.

**Status:** DRAFT. Descriptive only. FACT/OBSERVATION labelling as in `00_REPOSITORY_AUDIT.md`. `B/` = `app/backend/`, `F/` = `app/frontend/src/`.

## 1. Runtime shape

```
Browser (React SPA on Vercel)  ──HTTPS, cookie session──▶  Express monolith (Render, B/server.js)
        │                                                        │
        │  SSE (cookie only) /api/production/:id/events          ├─▶ PostgreSQL (Supabase)
        ▼                                                        ├─▶ Google Gemini / Vertex (text, image, speech, Veo video)
  localStorage: view state,                                      ├─▶ Google Drive (production media, default on Render)
  optional session token                                         └─▶ ffmpeg (optional dependency; rough-cut render)
```

- **One backend process, one database.** In-memory state exists for: the SSE bus (`B/events.js`), the media-generation queue (`B/generations.js`, concurrency default 1), Auto Production run/cancel flags (`B/server.js:7490-7491`), Drive OAuth nonces (`B/productionMedia.js:32`). These are lost on restart (see §6).
- The frontend is a monolith (`F/App.jsx`, 18k lines) with a string-valued `aiMovieView` state; **no router, no URL per screen**.

## 2. Two project families (important for the bridge)

| Family | Root table | Chain | Used by |
|---|---|---|---|
| **Movie / series (Story & Screenplay)** | `concepts` | `pitch_decks → character_sheets / three_act_structures → bit_sheets → scene_lists → screenplay_scenes` (version per row) | Story & Screenplay agent, Production Management (breakdown, shoot schedule) |
| **AI Movie** | `ai_movie_projects` (`backfill` JSONB holds story, synopsis, `characterArc`, `plot` beats, `screenplayBeats`) | `production_*` tables keyed by `project_id` | Story Bible, Cinematic Director, AI production pipeline |

- `B/convertProject.js` and `B/projectLinks.js` (added this season) create a **separate copy** across families, optionally linked by screenplay fingerprint. Linked/converted AI Movie rows are created with `stage_status.screenplay = approved` but **no production rows** (see `02` §2, cause 3).
- **The AI production pipeline — and therefore anything a CineFlow bridge would export — is keyed on `ai_movie_projects.id`.** A Movie-family project reaches it only through conversion.

## 3. The production data flow (authoring → production tables)

1. **Authoring source of truth:** `ai_movie_projects.backfill.screenplayBeats[].scenes[]` — `sceneHeading {en,hi}`, `content[]` blocks (`action`, `dialogue`, `transition`; dialogue has `character`, `line {en,hi}`, optional `parenthetical`, `extension` V.O./O.S.), `estimatedMinutes`, `card {purpose, emotion, intensity, turn}`. Block types are only those three; there is no flashback block in AI Movie.
2. **Screenplay approval** → `stage_status.screenplay = {status:"approved"}` (a JSON key; no approver or timestamp). Route `POST /api/ai-movie/stages/:stage/approve` (`server.js:7668-7730`) additionally calls `onScreenplayApproved` and `startAutoProduction("prepare")`. Other approval paths do not (see `02`).
3. **`analyzeScreenplay`** (`B/screenplayAnalysis.js:165`) copies the screenplay into `production_scenes` / `production_scene_elements` / `production_scene_assets` in **one transaction**, English-first (`text_en`, `text_hi`; **no Odia column**), minting codes `SC001…` and `D001…`. **Scene matching is positional** (`source_key = b{beat}s{scene}`), not by content.
4. **`registerScreenplayVersion` / `ensureDraftBlueprint`** (`B/blueprint.js`): a version row is written only when the fingerprint changes (`sha256(source_key:content_hash …)[0:32]`); one open blueprint row at most.
5. **Asset extraction** ("silent agent", `generateAiMovieAssetExtraction`, `server.js:3793-3845`, hard-coded `gemini-3.5-flash-lite`) → `ai_movie_projects.assets` → `production.js` `ingestAgentOutput` → `production_assets` (`CHAR/PROP/LOC/OTH` codes; `agent_details` vs `human_edits`; hash-deduplicated imports).
6. **Cinematic Director** (`B/spectacleDirector.js`, Gemini Pro): proposals in `ai_movie_cinematic_items` (`story_rec`, `screenplay_change`, `cinematic_direction`), tied to a scene by `scene_key` **and** a text hash; stale directions are never used.
7. **Shot division** (`B/shots.js`, via `/scenes/:id/divide`): AI, script notes or rules → `production_shots` (`SH001…`, project-scoped, `MAX+1`), links to assets and dialogue. **Gate 1: the director approves each scene** (`shot_status`).
8. **Blueprint**: prompt planning (`planning.js`, free), validation, approval (creates timeline placeholders). In Express mode `autoProduction.js` `runFinish` approves the Blueprint automatically after the last scene's shots are approved.
9. **Paid generation** (`generations.js`, only on a person's button press): reference sheets → keyframes → voices → video takes; **Gates 2–5** (media review) with one approved result per target (DB-enforced).
10. **Timeline, snapshot, export** (`timeline*.js`, `assemble.js`): layout-only timeline derived from approved media; immutable snapshots; ffmpeg rough cut (hard cuts) and a ZIP "edit package" (no checksums).

## 4. Approval state management (FACT)

| Object | Where | Values | Who/when recorded |
|---|---|---|---|
| Screenplay and other stages | `ai_movie_projects.stage_status` JSONB | `{status:"approved", feedback}` | none (only row `updated_at`) |
| Blueprint | `production_blueprints.status/approved_at/approved_by` | draft, approved, superseded | user id (no FK) |
| Scene shot division | `production_shots.shot_status` | draft, approved | none |
| Shot plan (optimizer) | `production_shot_plans.status` | draft, approved, superseded, restored | `approved_at`; approver only in audit event |
| Media | `production_generations.review` | pending, approved, rejected | none (only `created_by`) |
| Cinematic items | `ai_movie_cinematic_items.status/decided_by/decided_at` | pending, approved, rejected, applied, sent, superseded | yes |
| Assets | `production_assets.review_status` | **only ever `needs_review`; never written after default** | — |
| Audit | `production_audit_events` | `screenplay_analyzed`, `scene_divided`, `shot_plan_approved/restored`, … | actor id; **no events for blueprint approval, shot approval or media review** |

## 5. Versioning and identity (FACT)

- Versions: screenplay (int, fingerprint-only), blueprint (int, fingerprints and validation JSON — **no content snapshot**), scene `revision` (+1 when `content_hash` changes), asset `revision`/`imported_revision`, shot `revision`, prompts and generations (immutable rows, per-target `version`), shot plans (full `baseline` JSON).
- **Hash inputs exclude `text_hi`, parentheticals and extensions** (`screenplayAnalysis.js:148, 195`): such edits change neither the scene hash nor the fingerprint.
- There is **no combined "blueprint fingerprint"**; `production_blueprints` stores `screenplay_version` and `shot_fingerprint` (`[id, revision, durationSec]` per shot — numeric DB ids).
- The only immutable snapshot table is `production_timeline_snapshots` (trigger `forbid_snapshot_change`, UPDATE only).

## 6. Orchestration, persistence and recovery (FACT)

| Mechanism | State store | Survives refresh | Survives restart | Recovery |
|---|---|---|---|---|
| Auto Production (prepare/shots/finish) | `ai_movie_projects.auto_production_job` JSONB | yes | **no** — row stays `running`; no boot hook; the loopback helper needs the user's cookie from request time | "Run again" only for `failed`/`needs_attention`; **a stale `running` job has no button** |
| Media generations | `production_generations` rows; queue in memory | yes | rows marked `failed` at boot (`failStaleGenerations`) | user presses "Make again" |
| Exports | `production_exports` | yes | marked failed at boot | re-export |
| Write-scenes, add-scenes, write-all, doctors, sync, skip-start | `background_jobs` | yes | **resumed at boot** (max 3 resumes, 3 h) | automatic |
| Story auto-pipeline | `auto_pipeline_runs` | yes | resumed (≤3, last 12 h) and idle runs reaped after 10 min | automatic / manual resume |

Reusable orchestration: `B/jobStore.js` (generic job row with resume counters), `createWriteScenesJobs` (item loop, stop-between-items, public progress view), `reapStale…` / `resumeInterrupted…` patterns, `runControl.js` (cooperative cancel).

## 7. Cost architecture (FACT)

- Per-project limit `production_settings.budget_limit_usd` (default **$5**, `PRODUCTION_DEFAULT_BUDGET_USD`; 0–10000 or null). Enforced **only for media** (`assertWithinBudget(..., {media:true})` in `generations.js:271`); text/writing is never refused but is recorded.
- **Every cost is an estimate** from a hard-coded price table (image $0.04, voice $0.02/1,000 chars, video $0.15/s, text per-call constants, token prices in `usageLedger.js`). No provider billing data is imported anywhere.
- Spend is recorded **only on success** (`recordSpend` after media save); failed or restart-killed requests that a provider may still bill are not recorded. Reservation = sum of running rows' estimates; the check-then-insert has a small race across concurrent requests.
- Attribution: `production_spend` (project, kind) and `ai_usage_ledger` (user, project, model, tokens) — two different tables for overlapping text calls.

## 8. Media and storage (FACT)

- `production_media_files` (role, backend, storage key, mime, bytes, **sha256**, status, spool path, `UNIQUE(project_id, sha256)`), local or Drive backend; uploads spool locally and retry; 2 GiB cap per file; extension allow-list (no mkv/mxf/exr/fcpxml/edl).
- Media reads go through `GET /api/production/media/:id` (single range, `Cache-Control: private`). The browser never receives a Drive URL. No project scoping; no signed URLs.

## 9. Frontend structure relevant to production (FACT)

- Workspaces (`F/ProductionStudio.jsx:14-22`): Storyboard Designer, Blueprint, Image Studio, Video Studio, Audio Studio, Timeline, Export. **`blueprint` is redirected to Storyboard Designer (`F/App.jsx:9230`) and hidden from the sidebar (`:14554`); `Blueprint.jsx` and `ShotOptimization.jsx` are never mounted.** `PromptCard` (exported from `Blueprint.jsx`) is still used by Image/Video/Audio studios.
- State is fetched by SSE (`useLive.js`, falling back to 8 s polling; EventSource cannot send an Authorization header) and polling (Auto Production strip 5/8 s, shot division 4 s).
- Production labels are hard-coded English; the `LABELS` i18n object (`App.jsx:9503`) is not used by production components.
- Per-project settings UI precedent: `StylePicker.jsx` / `PATCH /api/production/:id/settings`; export UI: `ExportDelivery.jsx`.

## 10. Architectural facts that shape the integration

1. The bridge must read from `ai_movie_projects`-keyed data, and either add a Movie-family adapter or require conversion first.
2. Scene/shot/dialogue **codes are not stable identities** (positional scene keys; `MAX+1` shot codes; hash-matched dialogue codes) — see `02`/`11`.
3. There is no machine credential, no versioning, no idempotency, no pagination: all of these are **new** (see `05`, `10`).
4. Schema additions must follow the `ensure*Schema` pattern and register in `productionSchema.js`.
5. Existing automation auto-approves in several places; a Professional mode must replace each with "wait for the director" (list in `04` §5).
