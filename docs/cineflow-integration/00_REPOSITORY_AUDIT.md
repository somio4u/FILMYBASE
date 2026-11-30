# 00 — Repository Audit (FilmyBase × CineFlow AI, Stage 1)

> **Director review (Phase 1):** decisions, corrections and terminology are recorded in `18_DIRECTOR_DECISIONS.md`, which wins on any conflict. Contracts remain DRAFT, conditionally approved, not frozen.

**Status:** DRAFT for director review. Audit and planning only. No application code, schema, data or branch other than this documentation folder was touched.
**Audited:** repository `https://github.com/somio4u/FILMYBASE`, local path `/home/user/FILMYBASE`, branch `feature/cineflow-integration`, base commit `09c265c`, 30 Nov 2026.

## How to read this report

- **FACT** = read in the code or configuration, with a file (and usually line) reference. Paths are relative to the repository root; `B/` = `app/backend/`, `F/` = `app/frontend/src/`.
- **OBSERVATION** = my inference from facts. **ASSUMPTION** = not verified. **RECOMMENDATION** = proposal for your approval.
- **How the audit was done.** Six parallel read-only code reviews covered: (1) stack, infrastructure, authentication, tests; (2) production core modules; (3) media, timeline and UI modules; (4) the screenplay/production counter mismatch; (5) approval gates, orchestration, costs; (6) versions, fingerprints and revision data. I then independently re-checked the claims that most affect the design (listed in §11). Claims I did **not** re-check are labelled "audit finding (not independently re-verified)".
- **Not done (by instruction or by capability):** no tests were run for this stage, no paid provider was called, no database was queried (there is no live database in this sandbox), no secrets were read or printed. No findings below come from running the application.

---

## 1. Verified repository status

| Item | Result |
|---|---|
| Location | `/home/user/FILMYBASE` (also the Git top-level) |
| Remote | `origin` = `https://github.com/somio4u/FILMYBASE` (fetch and push) |
| Branch | `feature/cineflow-integration`, created from `claude/friendly-rubin-tu4rpn` at `09c265c`; no upstream set yet |
| Working tree | Clean before this stage; this stage adds only `docs/cineflow-integration/*` (untracked, not committed) |
| `main` | `eecd44b` (last deployed commit); the feature branch is exactly one commit ahead (`09c265c`, documentation only) |
| Other branches | `claude/friendly-rubin-tu4rpn` (equal to its remote), and a stale remote branch `origin/claude/friendly-ritchie-dec2y2` (Oct 2026, unrelated history; **not touched**) |
| Tags | none |

## 2. Repository structure (FACT)

- Top level: `.git`, `.github/workflows` (`android-build.yml`, `keepalive.yml`), `.gitignore`, `CLAUDE.md` (64 lines), `PRODUCTION_BLUEPRINT.md` (231), `PRODUCTION_WORKFLOW_MAPPING.md`, `STORY_BRAIN_DESIGN.md`, `PROGRESS.md` (~2,900 lines), `app/`, `docs/`, `exports/` (sample project artefacts), `scripts/` (backup-agent scripts only).
- Two independent npm projects: `app/backend` (`B/`) and `app/frontend` (`F/`, source in `app/frontend/src`). **No root `package.json`, no workspaces, no monorepo tooling.**
- `B/`: ~120 flat `.js` modules, `schema.sql`, `tests/` (116 test files), `fixtures/`, `fonts/` (Noto Sans Oriya and Devanagari), `seeds/`, `reference-material/akhada/`, `uploads/`, `media-spool/`, `.env.example`. **No `migrations/` folder.**
- `F/`: Vite + React; `android/` and `capacitor.config.json` (Capacitor wrapper); `vercel.json`.
- Sizes: `B/server.js` 22,361 lines (single-file Express app, ~460 route registrations across backend files); `F/App.jsx` 18,127 lines; `B/schema.sql` 325 lines.

**Missing files (reported, not invented):** `README.md`; `ROADMAP.md` (referenced by `CLAUDE.md:6,46`); the `agents/` directory and its four `agents/*.md` files (listed in `CLAUDE.md:25-31`); `render.yaml`; any `Dockerfile`; a root `vercel.json`; any CI workflow that runs tests. `PROGRESS.md` records the "Hero Agent" as deferred.
**Present:** `CLAUDE.md`, `PROGRESS.md`, `PRODUCTION_BLUEPRINT.md` (a plan only), `docs/AI-POST-PRODUCTION-WORKFLOW.md`, both `package.json` files, `B/schema.sql`.

## 3. Technology stack (FACT)

- **Backend:** Node.js, ESM (`"type": "module"`), Express ^4.19, `pg` ^8.12, `@google/genai` ^0.3, `google-auth-library`, `@supabase/supabase-js`, `multer`, `adm-zip` 0.6.1 (the only ZIP library), `exceljs`, `docx`, `pdfkit`, `pdf-parse`, `pptxgenjs`, `mammoth`; optional `ffmpeg-static`. Tests: Node's built-in runner (`node --test`).
- **Not present:** no JSON-Schema/validation library (no zod, ajv), no OpenAPI tooling, no JWT library, no bcrypt (scrypt via `crypto`), no streaming ZIP writer, no HTTP rate-limit package. No `engines` field or `.nvmrc` (code uses `import.meta.dirname`, so Node ≥ 20.11 is implied — OBSERVATION).
- **Frontend:** React 18, Vite 5, Capacitor 8; no router, state library or tests.
- **AI:** Google Gemini/Vertex only (text, image `gemini-2.5-flash-image`, speech `gemini-2.5-flash-preview-tts`, video `veo-3.1-fast-generate-preview`; model names overridable by env).
- **Rule:** `CLAUDE.md:52-57` — "Tech stack (do not deviate without discussing first)". This audit therefore proposes no framework changes.

## 4. Database (FACT)

- PostgreSQL (Supabase in production). Pool in `B/server.js:259-263`; `search_path` forced to `public`.
- **Schema management:** `B/schema.sql` is the original base (starts with `DROP TABLE IF EXISTS`, applied by hand once). Everything newer is created at server start by ~44 idempotent `ensure*Schema(db)` functions (`CREATE TABLE IF NOT EXISTS`, `ALTER TABLE … ADD COLUMN IF NOT EXISTS`), chained from `B/server.js:22303-22340` and `B/productionSchema.js:30-60`. Each failure is logged and does not stop startup. **No migration tool, no schema-version table, no down-migrations.** Rationale recorded in `server.js:286-289` (the owner cannot run manual SQL).
- **IDs:** every production table uses `SERIAL` integer primary keys. UUIDs appear only for sync-job ids and temp file names. **There is no UUID on scenes, shots, dialogue lines or assets.**
- **Production tables hang off `ai_movie_projects(id)` with `ON DELETE CASCADE`**, not off `concepts`. The Movie (Story & Screenplay) side uses `concepts → pitch_decks → … → scene_lists → screenplay_scenes`.
- Table inventory (grouped): users/sessions; Movie story chain; AI Movie (`ai_movie_*`, doctors, caches); `production_*` (assets, agent imports, issues, audit events, scenes, scene elements, scene-asset links, shots, shot-asset/dialogue links, shot plans, generation units, prompts, generations, media files, spend, settings, reference images, blueprints, screenplay versions, timelines/tracks/clips/edits/snapshots, audio cues, exports, design tasks/submissions); drafts; `background_jobs`; `ai_usage_ledger`; writer learning; `project_links`.
- **Test databases** are built by calling the same `ensure*Schema` functions (run twice to prove idempotency).

## 5. Authentication and authorisation (FACT)

- Login `POST /api/auth/login` (`server.js:1754-1773`); scrypt password hashes; random 32-byte session token in `sessions` (30-day life); cookie `session_token` (httpOnly; `secure` and `SameSite=None` in production).
- `B/sessionToken.js:4-8`: the token is read from the cookie, else from `Authorization: Bearer <64 hex>` — **a user-session token, not a machine credential**. Login returns it only when asked (`returnToken:true`).
- Roles: `admin`, `director`, `production_manager`, `production` (outside "Production only" user, regex route whitelist), `designer`, `screenplay_writer`, `independent_writer` (gatekeepers in `writerAccess.js`, `designSubmissions.js`). `requireRole` at `server.js:1604`.
- **Every `/api/production/*` route is `requireRole("admin")`** (e.g. `productionMedia.js:277`, `events.js:44`); ownership is only an existence check — **any admin can read any project's media or data**.
- **No machine-to-machine credential exists** (no API keys, service tokens, OAuth clients). The only non-user mechanism is an HMAC-signed public character-script link (`server.js:16276-16316`, `PUBLIC_LINK_SECRET`; a dev-only fallback constant is used if the variable is unset — OBSERVATION: confirm it is set in production).
- CORS: single origin (`FRONTEND_URL`), credentials on. **No CSRF token or Origin check; no rate limiting; no login throttling.** Security headers: `B/securityHeaders.js`; `express.json` limit 10 MB.

## 6. API conventions (FACT)

- URLs `/api/<area>/…`, kebab-case, integer ids. **No `/v1` versioning, no pagination, no idempotency keys, no OpenAPI.**
- JSON in/out; errors `{ "error": "<plain-English>" }` (some routes add `code`); statuses used: 400, 401, 403, 404, 409, 422 (rarely 413, 502). Global handler returns `500 {error}`.
- Media: `GET /api/production/media/:id` streams stored files with single-range support; no project scoping, no signed URLs (`productionMedia.js:227-284`).
- Long jobs: job ids + polling (`background_jobs` table, resumed at boot, max 3 resumes, 3-hour give-up) and an in-process SSE bus (`events.js`, per-project, not durable, single instance).
- Health: `GET /api/health` → `{status:"ok", message:"Backend is alive"}`.

## 7. Deployment and environment (FACT)

- Backend on Render, frontend on Vercel, database/photo storage on Supabase; **both hosts auto-deploy on every push to `main`** (`PROGRESS.md:44-70`). No deploy config is in the repository (settings live in the dashboards).
- Workflows: `keepalive.yml` (ping every 5 min), `android-build.yml`. The backend also self-pings every 4 minutes.
- Environment variable **names** (no values read): core (`PORT`, `NODE_ENV`, `DATABASE_URL`, `FRONTEND_URL`, `BACKEND_URL`, `PUBLIC_LINK_SECRET`), AI (`GEMINI_API_KEY`, `GOOGLE_SERVICE_ACCOUNT_JSON`, `GOOGLE_CLOUD_LOCATION`, `IMAGE_MODEL`, `SPEECH_MODEL`, `VIDEO_MODEL`, `MODEL_429_FALLBACK`, `MODEL_AUTO_UPGRADE`, `MODEL_AUTO_REPLACE`, `VEO_ALLOWED_SECONDS`, `VEO_MULTI_CUT`), credentials-at-rest (`SETTINGS_ENCRYPTION_KEY`), Google Drive/OAuth (`GOOGLE_CLIENT_ID/SECRET`, `GOOGLE_DRIVE_ROOT_FOLDER_ID`), storage (`MEDIA_BACKEND`, `MEDIA_ROOT`, `MEDIA_SPOOL_DIR`, `SUPABASE_*`), cost/limits (`PRODUCTION_DEFAULT_BUDGET_USD`, `PIPELINE_CONCURRENCY` — **code default is 1**, `COST_*`, `PRICE_*`, `ESTIMATE_SCALE`, `USD_INR_RATE`), `FFMPEG_PATH`.
- Media storage: Google Drive (default when `RENDER` is set) or a local folder (`mediaStore.js:647-650`).

## 8. Testing infrastructure (FACT)

- `npm test` in `B/` (`node --test --test-concurrency=1 tests/*.test.js`); ~116 test files, ~850 tests at the last full run recorded in this project's history (not re-run for this stage).
- DB tests need a local Postgres (`TEST_DB`, `PGUSER`, `PGHOST`). Mocks of Google exist (`tests/mockGemini*.js`, `mockDrive.js`, `mockGoogleServer.mjs`). No frontend tests. No CI runs tests. No test starts the whole server (it listens on import).
- **Not covered:** real Google image/voice/video behaviour; the full route stack end-to-end.

## 9. Conventions that constrain the integration (from `CLAUDE.md` / `PROGRESS.md`)

- Small steps; update `PROGRESS.md` after every step; plain-language explanations; the owner is not a professional coder.
- **Every long-running action must show visible progress that survives a reload** (`CLAUDE.md:15`).
- Schema changes must ship as idempotent code, never a manual SQL step (`PROGRESS.md:1309`).
- Merge to `main` (= deploy) only on the owner's explicit word.

## 10. Reference document

`docs/AI-POST-PRODUCTION-WORKFLOW.md` (263 lines) was read first. Its statements were **re-verified in part** during this audit; where this audit found differences they are recorded in `02_BUG_AND_RISK_REPORT.md` §6 (corrections to the reference document).

## 11. Claims I re-checked myself against the code

| Claim | Result |
|---|---|
| `send-to-production` guard reads only `stage_status.screenplay.status === "approved"` | confirmed (`B/spectacleDirector.js:229, 468`) |
| Project GET invents "approved" for every stage in `backfill` when `stage_status` is `{}` | confirmed (`B/server.js:7812-7822`) |
| Last-beat / approve-all approval runs `syncProductionQuietly` only (no `onScreenplayApproved`, no `startAutoProduction`) | confirmed (`B/server.js:5741-5762`) |
| `copyAiMovie` copies `auto_production_job` and `stage_status`, but no `production_*` rows | confirmed (`B/drafts.js:279`: override list excludes `auto_production_job`) |
| `PIPELINE_CONCURRENCY` default | **1** (`B/generations.js:216`); one audit report said 2 — corrected |
| `agents/` directory | does not exist |
| Blueprint view redirected and hidden | confirmed (`F/App.jsx:9230`, `:14554`) |
| Models and endpoints | confirmed (`B/providers.js:67-70`) |
| `jsonschema` and `yaml` available for validating the documents I produced | yes (used in `14_TEST_AND_ACCEPTANCE_PLAN.md` §9) |

Everything else in this audit set is an **audit finding** from the read-only reviews; the file/line references are given so they can be checked.

## 12. Index of this documentation set

`00` this report · `01` architecture · `02` bugs and risks · `03` reusable modules · `04` production modes · `05` bridge architecture · `06` data contract (JSON Schema) · `07` OpenAPI · `08` offline package schema · `09` database migration plan · `10` security · `11` revision protocol · `12` UI plan · `13` roadmap · `14` tests · `15` rollback · `16` CineFlow handover specification · `17` sample; `18` director decisions; `19` Phase 1 safety report blueprint.
**All proposed contracts and schemas are DRAFTS pending the director's approval.**
