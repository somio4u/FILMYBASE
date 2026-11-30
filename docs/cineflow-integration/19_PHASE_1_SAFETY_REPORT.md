# 19 — Phase 1 Safety Report (safety net and baseline verification)

**Date of run:** 2026-11-30. **Scope:** Phase 1 only. Nothing in this report implements Phase 2 or later.
**Labels:** **VERIFIED** = I ran or read it in this sandbox. **ASSUMED** = reasoned or from general knowledge, not checked against your real accounts. **UNVERIFIED** = could not be checked here.
No production service was contacted. No environment variable *value* is shown anywhere. No private screenplay text is in this report.

## 1. Repository safety (Task A) — all VERIFIED
| Check | Result |
|---|---|
| Current branch | `feature/cineflow-integration` |
| HEAD | `09c265c` — unchanged from Stage 1 |
| `main` | local `main` = `eecd44b`; `origin/main` = `eecd44b` (untouched) |
| Audit documents present | all 18 Stage 1 files existed at the start of Phase 1 (`00`–`17`) |
| Application source modified | **No.** `git diff` and `git diff --cached` were empty throughout, including after the full test run |
| Staged / unexpected files | none; the only untracked path is `docs/cineflow-integration/` |
| Reset / discard / overwrite | none performed |

A repo-level script `scripts/auto-backup.sh` exists. It commits and pushes to **one named branch** (`claude/friendly-rubin-tu4rpn`) from the owner's own computer; it is a *git* backup, **not** a database backup, and it is not active in this sandbox (VERIFIED by reading it). Note for you: if it runs on your Mac while the working branch is different it stops by itself ("wrong branch"), per its own header.

## 2. Documentation updates (Task B)
Created: `18_DIRECTOR_DECISIONS.md`, this file. Updated to reflect the decisions and corrections: `00`–`05`, `07`–`17` (banner pointing to `18`), plus content edits in `04`, `05`, `09`, `10`, `11` (new Appendix A), `12`, `13` (new 13-phase order), `14`, `16`; and the draft contract files `06`, `07`, `08`, `17`.
The contracts are described as **conditionally approved, not final, not frozen** in their own text.
Material changes (all documented in `18` §3):
- `06`: identity split into uid / display code / order / content revision / source id / lineage (`lineage`, `contentFingerprint` added); `aspectRatio` is any `W:H`; new `resolutions` (source/generation/delivery); `capabilities.identityStability` (required) and `fingerprintAlgorithms` added; descriptions state that casting and audio are CineFlow-owned.
- `07`: status-report enum gained `adopted`, `rejected`, `deferred` (previously inconsistent with `11`).
- `17`: sample now exercises 2.39:1, `identityStability`, `lineage`, `contentFingerprint`; fingerprint recomputed with the specified algorithm.
- Duplicate decision id `D-3` split into `D-3` and `D-3-UI`; test count corrected 838 → 858.

## 3. Verification evidence (all VERIFIED unless stated)
**Contract checks (run after the edits):**
- `06` is a valid JSON Schema (Draft 2020-12): **passed**. `08`: **passed**. `07` parses as YAML, 11 paths: **passed**.
- `17` validates against `06`: **0 errors**.
- Negative tests rejected as intended: aspect ratio `"wide"`, zero resolution width, unknown lineage origin, missing `identityStability`. Accepted: 16:9, 9:16, 1:1, 4:3, 3:4, 2.39:1, 1.85:1, 2.00:1, 21:9.
- A sample package manifest validates against `08`; a path containing `../` is rejected.
- **Schema validation only.** The *semantic* validator (reference integrity, duplicates, symmetry, checksums) **does not exist yet** (Phase 6). The checks above prove structure, not that FilmyBase can produce such data.
**Canonical JSON fingerprint:** Python and Node reference implementations produce **identical output on all 9 vectors** (`11` App. A), identical negative-case rejections (float, oversized integer, lone surrogate), and the same fingerprint for `17`. This shows the two implementations agree; a third (CineFlow) must run the vectors itself.
**Baseline tests (Task E):** see §4 "Baseline test results".

## 4. Environment verification (Task C) and code facts
**Tooling (VERIFIED):** Node.js v22.23.4; npm 10.9.9; PostgreSQL client `psql` 16.15 and `pg_dump` 16.15; PostgreSQL **server** 16.15 installed locally (cluster `16/main`, was down, I started it; no install); FFmpeg 6.1.1 available. Backend dependencies already present (`node_modules`, 288 entries); frontend `node_modules` present (114). Nothing was installed.
**Test command (VERIFIED):** `npm test` in `app/backend` = `node --test --test-concurrency=1 tests/*.test.js` (120 files in `tests/`). No frontend tests, no CI that runs tests (`.github/workflows` contains only a mobile-build and a keep-alive job).
**Mock providers (VERIFIED):** `tests/mockGemini.js`, `mockGeminiServer.mjs`, `mockGoogleServer.mjs`, `mockDrive.js`.
**Disposable test database (VERIFIED):** tests connect to local database `filmmaking_app_test` as `root` over the local socket (their own default; `TEST_DB`, `PGUSER`, `PGHOST` can override). `DATABASE_URL` is **not set** in this sandbox, so no test can reach Supabase. There is also a local development database `filmmaking_app` (the server's fallback when `DATABASE_URL` is unset); tests do not use it.
**Safety precaution (VERIFIED):** one AI credential variable *is* present in this sandbox's environment. I ran the suite with it (and `DATABASE_URL` and similar) **removed from the test process** so a real provider call could not happen. I did not print any value.
**Paid-media entry points (VERIFIED by grep and reading, for Phase 5):** image/video/speech provider functions are referenced only in `generations.js`, `pipelineRoutes.js`, `providers.js`. Paid jobs are created only by `start()` (`generations.js:262`), reached only through `generateReference / generateVoice / generateKeyframe / generateTake` from `POST /api/production/:projectId/generate` (`pipelineRoutes.js:323-345`). The queue is **in-process** (`enqueue`/`pump`, `generations.js:219`). At boot, `failStaleGenerations` (`generations.js:67`) marks any "running" job as *failed*. ⇒ A restart can leave a provider request that was already sent but is now shown as failed (billing hazard, flagged in `18` §3.7.3). Whether `auto_pipeline_runs` (older Movie-family pipeline, `server.js:8932`) can reach a paid provider is **UNVERIFIED**.
**Other observation (VERIFIED, code):** the server connects to the hosted database with `ssl: { rejectUnauthorized: false }` (`server.js:261`) — traffic is encrypted but the server certificate is not verified. Recorded as a security note for `10`; not changed.

### Baseline test results (Task E) — VERIFIED
Run: `npm test` on branch `feature/cineflow-integration`, local disposable database, mock providers, AI credentials removed from the process.
| Metric | Result |
|---|---|
| Tests | **858** |
| Passed | **858** |
| Failed | **0** |
| Skipped / cancelled / todo | **0 / 0 / 0** |
| Duration | **≈ 191 s** (191,016 ms) |
| Failing tests | none |
| Working tree after the run | unchanged |
No test was edited. The earlier documents said "838": that was a figure from before more tests had been added; **858 is the measured number now**. One test (a money-limit test) was flaky in an earlier session; it did not fail in this run. This proves the *existing mocked suite* passes; it says nothing about live Gemini/Veo behaviour (UNVERIFIED, as before).

## 5. Database backup and recovery readiness (Task D)
### What I could verify here
- **Local tooling works (VERIFIED):** `pg_dump -Fc` of the local fixture database (85 tables, ≈ 0.9 MB, 0.3 s) → `pg_restore` into a new scratch database → **all 85 tables present and identical row counts in every table** (hash of counts matched). I then dropped the scratch database and deleted the dump file. This demonstrates the *procedure and tools*; it is not a restore of your production data.
- **Schema bootstrap behaviour (VERIFIED, code):** the live schema is created by idempotent `ensure*Schema` functions run at every server start (`server.js:22322`, `productionSchema.js`); `schema.sql` is a historical reference file and **is not executed by the server** (`server.js:289` comment; no code reads it). **Do not run `schema.sql` against any existing database** (it was not run). There is no schema-version table (D-10 will add one).
### What cannot be verified from here (BLOCKERS — need you)
| Question | Why unknown | Owner-side check |
|---|---|---|
| PostgreSQL version of the hosted database | no network/credentials by design | in the Supabase SQL editor run `select version();` (read-only) |
| Supabase backup availability | plan-dependent; ASSUMED: paid plans keep daily backups for a limited period, free plans may not offer downloadable backups | Supabase dashboard → Project → Database → **Backups** |
| Point-in-time recovery | an optional paid add-on (ASSUMED) | same page; look for "Point in Time" |
| Render rollback | ASSUMED: Render lets you redeploy a previous deploy from the service's Deploys/Events list; retention not verified | Render dashboard → backend service → **Deploys** → pick the earlier deploy → "Rollback" (look, do not click) |
| Restoration to a scratch database | requires a dump from the real database | see below |
### Owner-side procedure for a safe, offline backup (instructions only — not run)
1. **Use a direct or session connection string, not the transaction pooler.** The app's example connection string uses the *pooled transaction* port (6543, per `.env.example`); `pg_dump` is not reliable through a transaction pooler (ASSUMED, general Postgres/pgbouncer behaviour). In Supabase: Project Settings → Database → *Connection string* → choose "Direct connection" or "Session pooler".
2. On a computer with `pg_dump` 16 or newer (the same major version or newer than the server), set the password in your terminal session **without typing it into a chat or a file in this repo**: `read -s PGPASSWORD; export PGPASSWORD`.
3. Dump to a folder **outside** the repository: `pg_dump "<connection string without password>" -Fc --no-owner -f ~/filmybase-backups/filmybase-$(date +%F).dump` (custom format, read-only on the database).
4. Check it: `pg_restore --list ~/filmybase-backups/<file> | head` and note the file size.
5. **Rehearse the restore on a scratch database on your own machine (never the production one):** `createdb filmybase_restore_test && pg_restore --no-owner -d filmybase_restore_test <file>`, then compare row counts of a few tables with the Supabase table editor.
6. Store the dump somewhere private; it contains your whole creative work. Never commit it; never share it in chat.
7. Do **not** run any `DROP`, `TRUNCATE`, `schema.sql` or restore against the production database as part of this.
Until step 1–5 is done, **no schema-touching phase (Phase 4 and later) should be approved** — Phase 2 does not change the schema (see §9).

## 6. Production mismatch diagnostics (Task F) — owner-executable, read-only
**Purpose:** find out which of the five code-level causes produced "67 shots ready for review" next to zero counters and an "approved" indicator, followed by "final screenplay must be approved before directions can be sent". **I did not run these against production.** I ran each statement against the local, fixture-only test database (with an id that matches nothing) to prove it is valid SQL and read-only (VERIFIED). The first draft of the Stage 1 query set had one wrong column name (`event_type`; the real column is `action`); it is corrected here.
### Safety rules
- Run in the Supabase **SQL editor** (or `psql`) as a single block starting with `BEGIN READ ONLY;` and ending with `ROLLBACK;` — the database itself then refuses any write.
- Results contain ids, counts, dates, statuses and the system-generated job message (which contains numbers, not script text). **Omit the `title` column before sharing** if titles are private. No screenplay or dialogue text is selected.
- Change nothing in the app while diagnosing; do not press "Approve", "Send" or "Auto Production" on the affected project until the results are in.
### Step 0 — find the right AI Movie project id
The 67-shot screen belongs to an **AI Movie** project (a Movie-family project has no production rows). Run D0 and match by **title and last-updated date** to the project on your screen; the `id` column is the project id. If the screen was a **draft copy**, the draft has its **own** project id (different from the original): D3 tells you. If two rows look alike, pick the one whose `updated` date matches the last time you touched it.
### The queries (replace `<ID>` with the number from D0)
```sql
BEGIN READ ONLY;
-- D0: find the project id
SELECT id, title, screenplay_only, created_at::date AS created, updated_at::date AS updated,
       stage_status->'screenplay'->>'status' AS screenplay_stage
FROM ai_movie_projects ORDER BY updated_at DESC LIMIT 20;
-- D1: what the approval guard and the banner read
SELECT id, stage_status = '{}'::jsonb AS stage_status_empty, stage_status->'screenplay'->>'status' AS screenplay_stage,
       auto_production_job->>'phase' AS job_phase, auto_production_job->>'status' AS job_status, auto_production_job->>'message' AS job_message,
       (SELECT count(*) FROM jsonb_array_elements(COALESCE(backfill->'screenplayBeats','[]'::jsonb)) b WHERE b->>'status'='approved') AS beats_approved,
       (SELECT count(*) FROM jsonb_array_elements(COALESCE(backfill->'screenplayBeats','[]'::jsonb)) b WHERE (b->>'autoApproved')::boolean) AS beats_auto_approved,
       jsonb_array_length(COALESCE(backfill->'screenplayBeats','[]'::jsonb)) AS beats_total
FROM ai_movie_projects WHERE id = <ID>;
-- D2: what the counters read
SELECT (SELECT count(*) FROM production_scenes WHERE project_id=<ID>) AS scenes_total,
       (SELECT count(*) FROM production_scenes WHERE project_id=<ID> AND in_latest) AS scenes_in_latest,
       (SELECT count(*) FROM production_shots WHERE project_id=<ID>) AS shots_total,
       (SELECT count(*) FROM production_shots s JOIN production_scenes sc ON sc.id=s.scene_id WHERE s.project_id=<ID> AND sc.in_latest) AS shots_visible,
       (SELECT max(version) FROM production_screenplay_versions WHERE project_id=<ID>) AS screenplay_version,
       (SELECT count(*) FROM production_blueprints WHERE project_id=<ID>) AS blueprints;
-- D3: is it a draft copy?
SELECT d.id AS draft_id, d.draft_number, d.kind, d.status, d.parent_draft_id, p.project_ref AS parent_project_id
FROM project_drafts d LEFT JOIN project_drafts p ON p.id = d.parent_draft_id
WHERE d.module='ai_movie' AND d.project_ref = <ID>;
-- D4: which approval path ran (actions and dates only)
SELECT created_at, action, entity FROM production_audit_events WHERE project_id=<ID> ORDER BY created_at DESC LIMIT 20;
-- D5: linked/converted from a Movie project? (no rows = not linked)
SELECT * FROM project_links WHERE ai_movie_id = <ID>;
ROLLBACK;
```
### How to read the answers (each row maps to a verified code path)
| You see | It means | Code |
|---|---|---|
| D1 `job_message` contains "shots to check", but D2 `shots_total = 0` and `scenes_total = 0` | **stale stored message** + production rows missing: very likely a **draft copy** (D3 returns a row) or a project whose production data was never created | message text: `autoProduction.js:116`, stored in `auto_production_job`; the whole row incl. the job is copied by `copyAiMovie`, which copies no `production_*` rows (`drafts.js:271-292`) |
| D1 `screenplay_stage` empty/NULL and `stage_status_empty = true`, but beats are approved | the UI shows "approved" although nothing was recorded (invented), and the approval guard refuses ("final screenplay must be approved…") | invention: `server.js:7812-7822`; guard reads the real value |
| D1 `screenplay_stage = 'approved'`, D4 has **no** `screenplay_analyzed` row, D2 all zero | the screenplay was approved through **approve-all** or the **last beat**, which never calls the production hook | `completeAiMovieScreenplayApproval` (`server.js:5741`) vs the route that does call `onScreenplayApproved` (`server.js:~7726`) |
| D2 `shots_total > 0` but `shots_visible = 0` | the scenes are hidden by `in_latest = false` after the screenplay changed | `in_latest` handling in `screenplayAnalysis.js` re-analysis (see `02` §2.2; the exact hide location was not re-read in Phase 1) |
| D5 returns a row and D2 is all zero | a linked/converted project that was never synced into production | `convertProject.js:148`, `projectLinks.js` |
| D1 `beats_auto_approved > 0` | beats were approved by the "write the whole screenplay" loop, not by a person | `aiMovieWriteAll.js:67-70` |
**What to send back:** the result rows of D1–D5 with the `title` and, if you prefer, `job_message` removed. Numbers and statuses are enough; I will state the cause and I will not guess.

## 7. Remaining blockers
1. **Production-side facts** (Postgres version, Supabase backup/PITR, Render rollback): need you (§5).
2. **The production diagnostic results** (§6): need you.
3. **Hosted-DB restore rehearsal:** needs a real dump (§5 steps 1–5). Phase 4 and later must not start before it.
4. **Provider behaviour** (live Gemini/Veo, billing on restart-failed jobs, whether providers return durable operation ids): UNVERIFIED; no live access by instruction.
5. **`auto_pipeline_runs` paid-provider reach:** UNVERIFIED (needed for Phase 5).
6. **Element-level shape of Odia content** in `ai_movie_screenplay_translations.content`: not yet read (read-only task for the start of Phase 4).
7. **Semantic validator, ZIP library choice, OpenAPI `$ref` tooling:** future phases; not blockers for Phase 2.

## 8. Verified vs assumed — summary
Verified: repo state, branch/HEAD/`main`, environment versions, test baseline (858/858), local backup→restore drill, schema bootstrap behaviour, the code paths named in §6 and §9, contract/schema validation results, fingerprint vectors across two languages. Assumed: Supabase/Render plan features, pooler behaviour for `pg_dump`, which of the five causes occurred on your screen. Unverified: anything involving live Gemini/Veo, billing, or your production data.

## 9. Proposed Phase 2 — narrow repair scope (PROPOSAL; **no code was changed**)
**Principle:** fix what the director sees and make the hooks reliable, **without** schema changes, identity changes, mode work, Blueprint/Optimizer restoration (Phase 3) or contract work. All fixes are free (no AI call) and reuse existing functions. Existing behaviour for healthy projects must not change.
| # | Problem (verified) | Proposed change | Files / functions likely touched |
|---|---|---|---|
| P2-1 | **Missed approval hook:** approving the last beat or pressing *Approve all* marks the stage approved but never reads the screenplay into production (no scenes, version or draft blueprint) | After the stage is marked approved, call the same free `onScreenplayApproved` that the normal stage-approve route calls; log failures visibly (P2-6). Whether these paths should also start Auto Production like the other route is a **director decision (D-22; recommend: no)** | `server.js`: `completeAiMovieScreenplayApproval` (~5741), `approveAiMovieScreenplayBeatNow`, `approveWholeAiMovieScreenplayNow`; reuse `blueprint.js: onScreenplayApproved` |
| P2-2 | **Fabricated "approved":** when `stage_status` is `{}` the project GET reports every stage as approved | Keep old projects usable, but return the entry as `{status:"approved", recorded:false, inferred:true}` and make UI show "Approved (not recorded)" with a one-click **Confirm** that writes a real record (with approver and time, D-17). Production guards must not treat an inferred approval as a real one | `server.js` (~7806-7826); frontend `App.jsx` stage consumers (`getAiMovieCurrentStage` ~9027; `setAiMovieStageStatus` ~10109, ~10259, ~10400) and the approved-indicator rendering |
| P2-3 | **Stale Auto Production message** ("N shots to check") is stored text, displayed with no check that it is still true | Store the *facts* (`pendingShots`, `at`, `projectId`) in the job and build the sentence at display time from live `production_*` rows; show the job message only while it is current (job running, or newer than the last production change) | `autoProduction.js:116` (message creation), `server.js` job setter (~7497-7510) and GET job (~7639-7644), `frontend/ProductionStudio.jsx:134-136` |
| P2-4 | **Draft copy inconsistency:** `copyAiMovie` copies the project row (including `stage_status` and `auto_production_job`) but no production rows | Reset `auto_production_job` to null in the copy (like `story_bible_job`/`cinematic_job` already are); and when a copy's screenplay stage is approved but it has no production rows, prepare them (see P2-5's self-heal) | `drafts.js`: `copyAiMovie` (271-292), `copyRow` overrides |
| P2-5 | **Converted/linked projects have no production rows**; also covers any project already hit by P2-1/P2-4 | One idempotent, free, self-healing function `ensureProductionPrepared(projectId)`: if the screenplay stage is *really* approved (not inferred) and there are no scenes, run `onScreenplayApproved`. Call it (a) when Production is opened for that project, (b) after convert/link sync, and (c) from an explicit **"Prepare production"** button. Repeat calls change nothing | new small function in `blueprint.js` or `production.js`; `pipelineRoutes.js` (GET pipeline ~53 + a `POST /api/production/:projectId/prepare`); `convertProject.js` (~148); `projectLinks.js` sync worker |
| P2-6 | **Silent failures and no recovery:** the hooks swallow errors (`console.error`: "approval itself still succeeded") and `startAutoProduction(...).catch(console.error)`; the owner never sees them | Record the outcome (`production_audit_events` action `production_planning_ok / failed` with the error text) and return `productionPlanning: {status, error, at}` in the project/pipeline GET; show a red banner with **Retry** (the P2-5 button). Keep the existing "approval itself must succeed" behaviour | `server.js` catch blocks near 5741-5762 and 7716-7730; `pipelineRoutes.js`; `ProductionStudio.jsx`; existing `production_audit_events` table (no schema change) |
**Not in Phase 2:** schema changes; uid/lineage; fingerprint v2; production mode; Blueprint/Optimizer entry points; any bridge/contract code; changes to Express generation.
**Regression and new tests required (write first, watch them fail, then fix; no existing test edited):**
1. Approve-all and last-beat approval → scenes, screenplay version and draft blueprint exist; failure of the hook is recorded and visible; approval still succeeds.
2. Project with beats approved and `stage_status = {}` → API returns `recorded:false, inferred:true`; guards refuse until confirmed; confirm writes approver+time; an old legacy project is **not** forced to re-review.
3. Auto Production message built from live data: after a draft copy or deleted shots it never claims shots that do not exist.
4. Draft copy → job reset, and (if approved) production prepared; parent unchanged.
5. Convert/link → production prepared only when the screenplay is really approved.
6. `ensureProductionPrepared` twice → no duplicate scenes/versions/blueprints (idempotent); screenplay changed → new version recorded, older approved work reported stale, never deleted.
7. In-latest hide scenario (`02` §2.5 #4) reported clearly instead of silently showing zero.
8. Full existing suite (858) green and unmodified; mocks only; no paid call.
**Risks to flag now:** P2-2 touches a rule that was added deliberately for old projects (`server.js:7816-7819` comment) — handled by keeping them usable but marking them inferred. P2-5 runs `analyzeScreenplay`, which still uses **positional** identity until Phase 4 — acceptable because it is idempotent and read-only with respect to the screenplay, and it records the version.

## 10. Files created or modified in Phase 1
**Created:** `docs/cineflow-integration/18_DIRECTOR_DECISIONS.md`, `docs/cineflow-integration/19_PHASE_1_SAFETY_REPORT.md`.
**Modified (documentation and draft contracts only):** `00`, `01`, `02`, `03`, `04`, `05`, `06`, `07`, `08`, `09`, `10`, `11`, `12`, `13`, `14`, `15`, `16`, `17` in the same folder.
**Not modified:** all application source, database schemas, data, tests, other branches, remote.
**Temporary (outside the repo, scratchpad):** test log, diagnostic SQL, fingerprint reference implementations and vectors. The local scratch database and dump file were deleted. The local PostgreSQL service was started (it was down); it is a local disposable service.
