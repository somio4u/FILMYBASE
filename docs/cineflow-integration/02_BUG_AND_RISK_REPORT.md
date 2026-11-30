# 02 — Bug and Risk Report

> **Director review (Phase 1):** decisions, corrections and terminology are recorded in `18_DIRECTOR_DECISIONS.md`, which wins on any conflict. Contracts remain DRAFT, conditionally approved, not frozen.

**Status:** DRAFT. Evidence labels: **V** = I re-checked the cited line myself; **A** = audit finding from a read-only code review, not independently re-verified. Nothing here was reproduced by running the application (no live database or paid provider was used). "Confirmed" means *confirmed in code*, not *observed failing*.

---

## 1. Summary table

| ID | Title | Type | Severity | Evidence |
|---|---|---|---|---|
| B-1 | Screenplay approved by last-beat / approve-all path never builds production scenes | defect | High | V |
| B-2 | UI invents "approved" when `stage_status` is empty; guard then refuses | defect | High | V |
| B-3 | Stored Auto Production message ("N shots to check") is never recomputed or cleared | defect | High | A |
| B-4 | Draft copies clone `auto_production_job` + `stage_status` but no `production_*` rows | defect (by design, misleading) | High | V |
| B-5 | Linked/converted AI Movies are marked approved with no production rows | defect | Medium | A |
| B-6 | Auto Production does not recover from a server restart; stale `running` has no button | defect | High | A |
| B-7 | Blueprint screen and Shot Optimizer UI unreachable; optimizer window closed by auto-approval | defect | High | V (UI), A (interaction) |
| B-8 | Shot codes (`SH###`) can be reused after deletion/merge/restore | defect | Medium | A |
| B-9 | Scene identity is positional; an inserted scene re-labels downstream content | design risk | High | A |
| B-10 | Hindi/parenthetical/extension edits are invisible to hashes, fingerprint and revision | defect | Medium | A |
| B-11 | No Odia column in production tables; Odia can be mislabelled English | defect/limit | High (for CineFlow) | A |
| B-12 | Failed or restart-killed media requests are never recorded in spend | defect | Medium | A |
| B-13 | Budget check-then-insert race across concurrent requests | defect | Low | A |
| B-14 | Reference and voice generation have no backend approval gate (only the money limit) | gap | Medium | A |
| B-15 | `frameDescriptions` writes do not bump shot `revision` (blueprint fingerprint blind to them) | defect | Low | A |
| B-16 | `production_assets.review_status` is never written | dead field | Low | A |
| B-17 | `restorePlan` refuses if *any* generation exists in the project, not only for merged shots | limitation | Low | A |
| B-18 | `timelineMath.js` header comment describes code that is not there | stale comment | Trivial | A |

---

## 2. The screenplay / production state mismatch (task §10)

### 2.1 The symptom
The interface showed together: (1) a message of 67 shots ready for review; (2) production counters of 0 scenes and 0 shots; (3) screenplay approval indicators that looked complete; (4) an error that the final screenplay must be approved before directions can be sent to production.

### 2.2 What each element actually reads (the root of the inconsistency)
The four elements read **four different stores**, and nothing keeps them consistent:

| UI element | Source | Evidence |
|---|---|---|
| "…shots… to check" message | stored JSON `ai_movie_projects.auto_production_job.message` — a snapshot written when a shot-division run ended; **never recomputed, never cleared** | A; text built at `B/autoProduction.js` (~l.117): "The shot division is ready — N shot(s) to check…". **There is no string "67 shots ready for review" in the code**; this is the closest. Rendered by `F/ProductionStudio.jsx:135` and `F/App.jsx:7242` |
| Scenes 0 / Shots 0 chips | live `production_shots JOIN production_scenes WHERE in_latest` via `/manifest` | A; `F/ProductionStudio.jsx:37-70`, `B/blueprint.js:153-250`, `B/shots.js:379-386` |
| Approval indicators | per-beat `backfill.screenplayBeats[].status` badges, plus a fallback that fabricates "approved" for every `backfill` key when the DB `stage_status` is `{}` | **V** `B/server.js:7812-7822`; badges `F/App.jsx:14895-14918, 15063` |
| "Approve the final screenplay first" | strict `stage_status.screenplay.status === "approved"` | **V** `B/spectacleDirector.js:229, 466-468` |

### 2.3 Root causes, ranked by code evidence
1. **Stale stored job message + production rows absent or hidden (B-3, B-4).** Strongest explanation for "67 shots" beside "0 shots". The message is stored JSON; the counters are live. They diverge when: (a) the project is a **draft copy** — `copyAiMovie` (`B/drafts.js:271-292`, **V** `:279`) clones the row including `auto_production_job` and `stage_status` but **no `production_*` rows** (an existing test, `tests/drafts.test.js:102`, asserts "Draft 2 starts with no production records", so this is intentional isolation, but the stale message travels); (b) the screenplay was regenerated or rewritten so its scenes fell out of the latest analysis (`in_latest=false`) — regeneration (`server.js:5660`) resets beats and clears approval but does not touch `auto_production_job` or production tables; (c) production rows were deleted or reset.
2. **`stage_status.screenplay` missing while indicators look approved (B-2).** Three code paths clear it while beats still read "approved": the Draft Agent when an edit needs review (`B/draftAgent.js:121`), the Cinematic Director rewriting a scene (`server.js:21985-21986`), "Generate screenplay" restarting from beat one (`server.js:5660`). Separately, legacy/imported projects whose DB `stage_status` is `{}` get **invented** "approved" states from the project GET (**V** `server.js:7812-7822`), so the UI shows approval while the guard (reading the DB) refuses. The frontend also sets approval locally after any 200 from `/approve` without re-fetching (`F/App.jsx:10578`).
3. **Approval by a path that never runs production planning (B-1, B-5).** **V** `completeAiMovieScreenplayApproval` (`server.js:5741-5762`) — used by the last-beat approve (`:5785`) and "Approve all" (`:5811-5815`) — sets `stage_status.screenplay` and runs `syncProductionQuietly` (assets only). It never calls `onScreenplayApproved` (scenes/version/blueprint) or `startAutoProduction`. Only the generic stage-approve route (`server.js:7681-7730`) does both, and **swallows** a failure of `onScreenplayApproved` (`:7727-7729`). `convertProject.js` and `projectLinks.js` insert approved projects and call neither (A).
4. **Lower likelihood:** the Auto Production loopback helper failing because the user's cookie is missing or expired (`server.js:7508-7525`); project-id mismatch between a draft's `project_ref` and the original (no evidence found in the production views).

**Most probable combined story (HYPOTHESIS):** a project with an approved screenplay and a finished shot-division run (stored message "N shots") was then branched into a draft or edited through the Draft Agent / regeneration. That left production rows missing or hidden, `stage_status.screenplay` cleared (or originally `{}` with the UI inventing approval), and the stored message never invalidated. **Code cannot say which actually happened; the database can.**

### 2.4 Read-only SQL the owner can run to confirm (replace `123` with the project id on screen)
```sql
-- 1. What the guard and the message read
SELECT id, title, stage_status->'screenplay' AS screenplay_stage,
       stage_status = '{}'::jsonb AS stage_status_empty,
       auto_production_job->>'status' AS job_status, auto_production_job->>'message' AS job_message,
       (SELECT count(*) FROM jsonb_array_elements(COALESCE(backfill->'screenplayBeats','[]'::jsonb)) b WHERE b->>'status'='approved') AS beats_approved,
       jsonb_array_length(COALESCE(backfill->'screenplayBeats','[]'::jsonb)) AS beats_total
FROM ai_movie_projects WHERE id = 123;
-- 2. What the counters read
SELECT (SELECT count(*) FROM production_scenes WHERE project_id=123) AS scenes_total,
       (SELECT count(*) FROM production_scenes WHERE project_id=123 AND in_latest) AS scenes_in_latest,
       (SELECT count(*) FROM production_shots WHERE project_id=123) AS shots_total,
       (SELECT count(*) FROM production_shots s JOIN production_scenes sc ON sc.id=s.scene_id WHERE s.project_id=123 AND sc.in_latest) AS shots_visible,
       (SELECT max(version) FROM production_screenplay_versions WHERE project_id=123) AS screenplay_version;
-- 3. Is it a draft copy?
SELECT d.id, d.project_ref, d.parent_draft_id, p.project_ref AS parent_project
FROM project_drafts d LEFT JOIN project_drafts p ON p.id = d.parent_draft_id
WHERE d.module='ai_movie' AND d.project_ref = 123;
```
Reading: a "…shots to check" message with `screenplay_stage` null or `stage_status_empty` true confirms causes 1 and 2; `shots_total > 0` with `shots_visible = 0` points to the `in_latest` hide; all zeros points to a draft copy or a never-synced project.

### 2.5 Reproducible test scenarios (to be written in Phase 2; none executed)
1. **Draft copy shows a stale message with empty production** — fixture project with approved screenplay + `analyzeScreenplay` + `auto_production_job.message="…67 shots to check…"`; `branchDraft`; assert the copy has the same job JSON, approved `stage_status.screenplay`, 0 production scenes, 0 shots. (Pattern: `tests/drafts.test.js`.)
2. **Approve-all leaves production empty** — project whose beats are all written, no production rows; POST `/api/ai-movie/stages/screenplay/approve-all`; assert `stage_status.screenplay` approved and 0 `production_scenes`; then POST `/blueprint/sync` and assert scenes appear.
3. **Guard fails with an apparently approved UI** — project with all beats `approved` and `stage_status = '{}'`; GET project → `stageStatus.screenplay.status === "approved"` (invented); POST `/cinematic/send-to-production` → 409 `screenplay_not_approved`.
4. **`in_latest` hide** — analyse, add a shot, change the beats so a scene key disappears, analyse again; assert the scene is `in_latest=false` and `listShots` / manifest return 0 shots.
5. **Linked/converted project** — convert Movie → AI Movie (`convertProject.js`), assert approval set and production empty until a sync.
**No existing test covers scenarios 2 or 3.**

### 2.6 Evidence still missing
The owner's actual `stage_status`, `auto_production_job` and production counts (queries above); whether the screen was a draft copy; which approval path was used (the `production_audit_events` row `screenplay_analyzed` and server log lines "Production planning after screenplay approval failed" / "Silent asset refresh failed" would show it); the exact on-screen wording; the browser network log for `/manifest`, `/auto-production`, `/cinematic`. `/cinematic/items/:id/approve` was not traced for screenplay-approval checks.

---

## 3. Blueprint and Shot Optimizer accessibility (task §11)

**FACT (V for UI).** `blueprint` is still defined in `PRODUCTION_WORKSPACES` (`F/ProductionStudio.jsx:18`) but `F/App.jsx:9230` rewrites it to `storyboardDesigner` and `:14554` hides it from the sidebar. `Blueprint.jsx` and `ShotOptimization.jsx` are compiled but never rendered. `TimelineView.jsx:244-246` shows a "Go to the Production Blueprint" button that lands on the Storyboard Designer.
**What is therefore unreachable:** blueprint inspection, validation results, estimated-cost table, the reopen button, shot-optimization proposals, approve/reject of proposals, restore of a previous plan. **Still visible:** the blueprint status chip, the money bar (spend vs limit), the Auto Production strip. `PromptCard` (exported from `Blueprint.jsx`) is used by the Image/Video/Audio studios — the file cannot simply be deleted.

**Backend (A):** all routes exist and work for `admin` only (a `director` login gets 403 everywhere). `createPlan` (propose) does **not** require the blueprint to be open; `approvePlan` and `restorePlan` do, and refuse when any shot in an accepted group has generated media, is a signature shot, when the plan is stale (`baseline_hash`) or has an error-level warning. `restorePlan` additionally refuses if **any** generation exists anywhere in the project.
**Interaction trap (B-7):** `runFinish` (`B/autoProduction.js:137`) approves the Blueprint automatically when the last scene's shots are approved; reopen has no button; so in the shipped flow the optimizer window is closed before a director could use it.

**Proposed director workflow** (design in `12` and `13` Phase 3): inspect blueprint → validation → estimate → reopen → review proposals → approve/reject → restore. **Cinematic-quality safeguard:** the optimizer must remain a *proposal engine with per-group accept/reject*, never auto-apply; its rules already protect signature shots, scene boundaries, changes of place and dialogue (A). Per the brief, shots must not be merged solely to cut cost — see `04` §6.

---

## 4. Approval gates and routes (task §12)

All production routes are `requireRole("admin")` with an **existence-only** project check (A). Condensed gate matrix (full table in the audit; key rows):

| Action | Backend verifies | Gap |
|---|---|---|
| Reference sheet generation | item exists; money (`generations.js:271`) | **no screenplay, blueprint, or shot gate** |
| Keyframe | scene shots approved; every linked asset has an approved reference (override flag `allowMissing`); money | no blueprint gate |
| Voice | line exists and has words; money | **no screenplay, blueprint, shot or reference gate** |
| Video take | an approved, ready keyframe exists; money | no blueprint gate |
| Media review | row ready; one approved per target (unique index) | — |
| Shot division approve | scene exists, ≥1 shot; approving the last scene triggers the `finish` phase | — |
| Blueprint approve | `validateBlueprint().ok` (no scenes/shots, screenplay changed, scene without shots, shots not approved, duplicate ids, bad duration, empty shot, missing/stale prompts) | **not required by any generation route** |
| Timeline export | snapshot exists; one export at a time | default placeholders = `black` (client-chosen) |
| Stage approve (`/ai-movie/stages/:stage/approve`) | stage name valid only — **no order check, no project-exists check** | any stage, any order |
| `/import-pictures` | shot picture needs approved shots | `autoApprove` is a client-supplied form field |

**Routes relying on the frontend for ordering:** reference and voice generation; blueprint approval is advisory for generation; `allowMissing`; the timeline placeholder policy; `/stages/:stage/approve` ordering.

### Everything that auto-approves today (must be switched off or gated in Professional mode — design in `04` §5)
1. `autoProduction.js:94-97` — approves every pending, non-stale cinematic direction and sends them to production (`:98`).
2. `autoProduction.js:137` — approves the Blueprint (via `onShotsApproved`, `server.js:22128-22131`).
3. `server.js:5767-5779` + `aiMovieWriteAll.js:67-70` — beats auto-approved during "Write the whole screenplay" (`autoApproved:true`).
4. `server.js:4031-4048` — "Proceed" on pasted material auto-approves the covered stages and, if screenplay, starts Auto Production.
5. `pipelineRoutes.js:79` → `generations.js:~375` — imported pictures approved when the client sends `autoApprove`.
6. `draftAgent.js:729-736` — revised story approved by itself after 2.5 s.
7. `shotPlans.js:229, 262` — plan approval/restore sets scenes' `shot_status='approved'`.
8. `productionSync.js:84, 103` — approval carried over to regenerated breakdown/schedule.
9. `server.js:8172-8180` (Akhada seed) approves four layers in one call.

---

## 5. Orchestration and recovery (task §13)
See the table in `01` §6. Key findings: Auto Production state survives refresh but not restart (**B-6**); its cancel flag is in memory; generation queue is in memory (rows are failed, not resumed); every other long job (`background_jobs`) resumes at boot with caps. Reusable: `jobStore.js`, `createWriteScenesJobs`, stale reapers, `runControl.js`. The CineFlow bridge **must not** depend on Auto Production state.

## 6. Cost management (task §14) and corrections to the reference document

- Money limit: default $5, media only, text exempt by design; all figures are **estimates**; **no verified billing data exists in the repository**; failed requests unrecorded (**B-12**); concurrency race (**B-13**); any admin can change the limit with no audit event; Money Meter vs `production_spend` can both count the same text call differently.
- Hard-coded unverified prices (all `COST_*`/`PRICE_*` env-overridable): image $0.04; voice $0.02/1,000 chars; video $0.15/s; text Pro $0.12 / Flash $0.01 / Flash-Lite $0.003 per call; Story Brain $2 in / $12 out per M tokens; meter table in `usageLedger.js:15-35`; shot-optimizer retry rates 10/25/45 % ("PROVISIONAL, not measured"); Veo multi-cut off ("unverified").

**Corrections to `docs/AI-POST-PRODUCTION-WORKFLOW.md`** (to be applied when the reference document is next edited; not changed now):
1. It states `PIPELINE_CONCURRENCY` default — code default is **1** (`generations.js:216`); `PROGRESS.md` once said 2.
2. It says the optimizer is "unusable in the normal flow unless the Blueprint is reopened": refined — *proposing* works without reopening; *approve/restore* need an open blueprint, and reopen has no UI.
3. Add: production tables have **no Odia slot**; scene identity is **positional**; hashes exclude Hindi text and parentheticals; `review_status` is never written; no combined blueprint fingerprint exists.
4. It lists `production_assets.review_status` implicitly as an approval state — it is dead.

## 7. Further risks relevant to the integration

| ID | Risk | Evidence |
|---|---|---|
| R-1 | **No project-scoped authorisation** on any production route or on media (`/api/production/media/:id`): any admin reads any project's files | A |
| R-2 | **No machine credential**; the Bearer path accepts only 30-day user-session tokens; EventSource and `<img>` cannot send Authorization headers | A |
| R-3 | CORS single-origin + `SameSite=None` cookie + **no CSRF/Origin check** | A |
| R-4 | **No rate limiting** (including login) | A |
| R-5 | Drive refresh token stored in **plaintext** columns of `production_drive_tokens` (AI keys in Settings are encrypted; this table is not) | A |
| R-6 | `PUBLIC_LINK_SECRET` falls back to a constant if unset | A |
| R-7 | ZIP readers (`pictureImport.js`, reference uploads) are zip-slip-safe by design (names never used as paths) but have **no entry-count or uncompressed-size limit** (zip-bomb risk); `adm-zip` buffers whole files (2 GiB cap on stored media exceeds Buffer limits) | A |
| R-8 | Existing packages (`timelineExport`, `assemble`) contain **no SHA-256 manifest**; timeline package media named `m1.mp4…`; classic package drops media above 150 MiB | A |
| R-9 | In-process SSE/queue state: not safe if the backend is ever scaled to >1 instance | A |
| R-10 | `server.js` monolith (22k lines) — higher blast radius for any route addition; no test starts the full server | A |
| R-11 | Odia: `promptsPdf.js` uses Helvetica (no Indic glyphs); no ffmpeg text/subtitle path exists; `guessLanguage` detects only Devanagari | A |
| R-12 | Stale or missing: `PIPELINE_CONCURRENCY` docs; `timelineMath.js` header | A |

## 8. Suspected issues (not confirmed)
- `reviewPlanWithModel` "money limit stopped the review" branch may be unreachable because text calls use the non-refusing guard (A, not traced).
- `/cinematic/items/:id/approve` may not check screenplay approval (not traced).
- `sceneInsert.js` / `sceneOrder.js` may affect scene keys (not read) — the positional-identity finding (B-9) rests on `screenplayAnalysis.js` and `screenplayParse.js` only.
- Lost-update risk if two admins edit the same project (shot edits use `revision` locks; many others do not).

## 9. What is **not** a bug (do not "fix")
- Production tables are not copied into drafts (intentional; tested).
- Text AI is exempt from the money limit (intentional; documented in code).
- `production_screenplay_versions` stores only fingerprints (design choice; see `11` for what an exporter must therefore snapshot itself).


---
## Phase 1 addendum (verified in Phase 1; see `19`)
- **Corrected diagnostic query:** the audit table column is `action` (not `event_type`); the full corrected, read-only set is in `19` §6.
- **Source of the "N shots to check" text:** `autoProduction.js:116`, stored in `auto_production_job.message` and displayed by `ProductionStudio.jsx:134-136` without checking that it is still current.
- **Draft copies copy the job:** `drafts.js` never mentions `auto_production_job`, so `copyAiMovie` copies it with the row (verified by search); production tables are not copied.
- **Restart hazard (B-new):** generation jobs run in an in-process queue; at boot `failStaleGenerations` (`generations.js:67`) marks "running" jobs as failed although a provider request may already have been sent and billed.
- **Database TLS (R-new):** the server connects with `ssl: { rejectUnauthorized: false }` (`server.js:261`): encrypted, certificate not verified.
- **Legacy hash coverage:** the legacy content hash omits parentheticals, extensions, labels, the other language side, translations, order and cinematic instructions (`screenplayAnalysis.js:148, 195`); see `18` §3.2.
- **Test count:** 858 passing at the Phase 1 baseline (earlier documents said 838).
