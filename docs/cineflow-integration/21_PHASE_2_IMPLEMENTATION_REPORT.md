# 21 — Phase 2 Implementation Report: screenplay approval and production synchronisation repairs

**Date:** 2026-11-30. **Branch:** `feature/cineflow-integration`. **Status of the code:** implemented in the working tree, **NOT committed, NOT pushed, NOT deployed**, awaiting the director's review.
**Verification levels used throughout:** **CODE** = read from the source; **LOCAL TEST** = executed here on a disposable local database with mock providers; **PRODUCTION** = checked against the real deployed system. **No production verification of any kind was possible or attempted.** The real cause of the earlier "67 shots versus zero" screen is **still unverified**, and **no real project has been repaired**.

## 1. Confirmed defects addressed (all CODE-verified; reproduced in LOCAL TESTS)
| # | Defect | Reproduced before the fix |
|---|---|---|
| P2-1 | Approving the last beat, or "Approve all", marks the screenplay approved but never reads it into Production | yes: expected 4 production scenes, found 0 (and 3 expected, 0 found for approve-all) |
| P2-2 | Approval indicators could not tell recorded, inferred, pending, rejected and stale apart; no approver/time was ever stored; an assumed ("inferred") approval looked the same as a real one | yes (no approver recorded; no distinction) |
| P2-3 | The "N shots to check" message is stored text and is shown with no check that it is still true | yes (reproduced in the pure test: a "67 shots" job shown for a project with 0 shots) |
| P2-4 | A draft copy inherited the original's Auto Production job and approvals | yes: the real `branchDraft` copied `{"phase":"shots","status":"waiting_for_you","message":"67 shots to check"}` into the copy |
| P2-5 | No way to read an approved screenplay into Production after the fact (draft copies, converted/linked projects, projects hit by P2-1) | yes |
| P2-6 | Failures of production planning were swallowed (`console.error` only); the owner never saw them; no retry | yes |

## 2. Root causes (CODE)
1. The two approval paths call `completeAiMovieScreenplayApproval`, which writes the stage and refreshes assets but, unlike the generic stage-approve route (`server.js` ~7726), never calls `onScreenplayApproved`.
2. `stage_status.screenplay` stored only `{status, feedback}`; the project GET invented `approved` for every backfill key when `stage_status` was empty, and nothing could distinguish that from a real approval.
3. `autoProduction.js:116` bakes counts into a sentence stored in `auto_production_job.message`; `ProductionStudio.jsx` displays it unconditionally.
4. `drafts.js` `copyAiMovie` copies the whole project row, including `auto_production_job` and `stage_status`.
5. No explicit, guarded, idempotent preparation action existed; the only re-read route (`POST /api/production/:id/blueprint/sync`) has no approval check.
6. The approval hooks catch and log errors, then return success with no outcome field.

## 3. Files and functions modified
**New modules (backend):**
- `stageApprovals.js`: `screenplayContentIdentity`, `approvalEntry`, `describeStageApprovals`, `legacyStageEntries` (pure, no database, no AI).
- `productionPreparation.js`: `getPreparationStatus` (read-only), `prepareProduction`, `confirmScreenplayApproval`, `registerProductionAfterApproval`, `describeAutoProductionJob`, `liveCounts`, `recordPlanningOutcome`, `sanitizeError`, `registerPreparationRoutes`.
- `screenplayApproval.js`: the three approval functions **moved verbatim out of `server.js`** (so they can be tested) and then repaired.
**Modified (backend):**
- `server.js`: the moved functions replaced by a thin wiring block (`createScreenplayApproval`); approve routes pass the signed-in person; the generic stage-approve route records approver/time/content identity and records (instead of swallowing) the planning outcome; `GET /api/ai-movie/projects/:id` returns `stageApprovals` and flags inferred entries; `GET …/auto-production` returns the live-checked job; `registerPreparationRoutes` mounted.
- `drafts.js`: `copyAiMovie` resets `auto_production_job` and marks copied approvals as inherited.
- `screenplayAnalysis.js`: added `previewScreenplayScenes` (pure, additive; a test proves it agrees with what analysis creates).
**Modified (frontend):** `ProductionStudio.jsx` (new `PreparationPanel`), `App.jsx` (approve notice, tooltip on assumed approvals), `AiMovieWriteAll.jsx` (approve-all notice).
**Not modified:** any existing test, `schema.sql`, any schema, `generations.js`, `providers.js`, `autoProduction.js`, `blueprint.js`, `planning.js`.

## 4. Regression tests added (29 new; 0 existing tests changed)
`tests/stageApprovals.test.js` (8), `tests/screenplayApprovalSync.test.js` (4), `tests/productionPreparation.test.js` (14), `tests/draftCopyJob.test.js` (3), helper `tests/phase2Fixtures.js` (synthetic data only). Mapping to the required coverage:
| Required | Test |
|---|---|
| 1 last-beat registers production | `screenplayApprovalSync` #1 |
| 2 approve-all registers production | `screenplayApprovalSync` #2 |
| 3 inferred does not satisfy guards | `stageApprovals` (3 tests), `productionPreparation` "3." |
| 4 confirmation records metadata | `productionPreparation` "3./4." and "confirmation…" |
| 5 stale job message | `productionPreparation` "5." and "5b." |
| 6/7 draft copy: job reset, original unchanged | `draftCopyJob` #1 |
| 8 explicit preparation | `productionPreparation` "8." |
| 9 repeat creates no duplicates | "8./9." (a repeat changes **no row at all**) |
| 10 concurrent | "10." (4 simultaneous requests: one does the work; no duplicates) |
| 11 unauthorised | "11." and "11b." (real writer gate has no rule for the new routes) |
| 12 GET does not modify | "12." (full production snapshot identical before/after) |
| 13 approved assets unchanged | "13." (assets, approved media, scenes byte-identical, including through the partial-repair path) |
| 14 partial/conflicting | "14." |
| 15 failures visible | "15./16." and `screenplayApprovalSync` #4 |
| 16 retry safe | "15./16." |
| 17 no paid provider | "17." (static: no provider imports; plus network blocked in every test) |
| 18 healthy Express flows | the existing 858 tests, unmodified |
**Test-first evidence (LOCAL TEST).** Before any repair I moved the approval functions verbatim into `screenplayApproval.js` (behaviour-preserving) and ran the new tests: the P2-1 tests failed with real assertion failures (expected 4 scenes, got 0; expected 3, got 0), and the draft-copy defect was reproduced against the unchanged `branchDraft` (job copied). The remaining modules did not exist yet, so their tests failed with "module not found" — that is an honest limitation of the "red" step for new code. After the repair all pass. **Mutation check:** disabling the advisory lock made the concurrency test fail (4 requests "prepared" instead of 1); restoring it passes.

## 5. Before and after
| Situation | Before | After |
|---|---|---|
| Last beat approved by hand / Approve all | stage approved; production left empty; no approver stored | stage approved **with approver, time, content identity**; the screenplay is read into Production (free); response carries `productionPlanning` |
| Same, but preparation fails | silent (console only) | approval still succeeds; response says `productionPlanning.failed` with a sanitised message; audit event stored; Production page shows red message + **Try again** |
| Old project, no stage record | screens show approved; guards refuse | screens still show approved (no forced re-review) but flagged **inferred**; Production page says "assumed approved… Confirm"; production guard refuses until confirmed |
| Auto Production banner after production vanished | "…67 shots to check…" | marked **stale**: "An earlier Auto Production run is recorded… no longer matches…"; original text kept as `historicalMessage` |
| Draft copy | inherits job and approvals as if new | job reset; approvals marked `inherited` (original approver/time kept as history); no production rows or media copied; Production page offers **Prepare production** |
| Converted/linked/earlier-affected project | no way to prepare | explicit **Prepare production** (POST), free and idempotent |

## 6. Approval-state handling
States returned in `stageApprovals.<stage>.state`: **recorded**, **inferred**, **pending**, **rejected** (changes requested), **stale**, plus `error` and `not_started`.
- *Recorded:* approval exists in `stage_status`; may carry `approvedBy {id,name}`, `approvedAt`, `screenplayVersion`, `contentIdentity`, `via`. Old records have none of these and **none is invented**.
- *Inferred:* an old project with no stage record; for the screenplay, only when every beat is approved by hand (**not** by "write the whole screenplay"). Never satisfies a production guard.
- *Stale:* only judged when the approval recorded a `contentIdentity` (a hash of the heading/blocks/action/dialogue production actually reads — not notes, tags or statuses). Unchanged legacy screenplays are never marked stale and never need re-review.
- *Confirm* (`POST /api/production/:id/confirm-approval`) turns inferred/stale into recorded with the authenticated person and time; never overwrites an existing recorded approver (a repeat is a no-op); a stale one keeps the earlier approval as `previous`. For an old project with an empty record it also writes the other stages as `legacy_inferred` so confirming one stage does **not** turn the others into "not started".
- Storage is the **existing `stage_status` JSON**; no schema change.

## 7. Production preparation behaviour
`GET /api/production/:id/preparation` (read-only) and `POST /api/production/:id/prepare`, both admin-only. Prepare requires a **recorded** approval; free (no AI); serialised per project by an advisory lock; and:
- nothing in Production yet → runs the same free routine as screenplay approval (scenes, version 1, draft Blueprint);
- already matches → `already_prepared`, **no write at all**;
- scenes match but the version record or Blueprint is missing → adds only those (`repaired_partial`);
- scenes exist but **disagree** with the screenplay (changed, missing, extra, or hidden) → `conflict`: **nothing is changed**, counts are reported, a person must review (scene identity is still positional, so automatic remapping could attach old work to the wrong scene).
Opening the page only calls the read-only status route. Approve-all / last-beat approval use the same function, so they too refuse to touch existing disagreeing data; they never start Auto Production (D-22).

## 8. Error recovery behaviour
Outcomes are stored in the existing `production_audit_events` (`production_planning_ok / _failed / _conflict`). Status shows the last outcome, the next action (`prepare`, `retry`, `confirm_approval`, `review_conflict`) and a human message. Errors shown or stored pass through `sanitizeError` (removes URLs/connection strings, bearer tokens, API keys, `password=`/`token=`/`secret:` pairs; caps at 300 characters). A failed preparation can be retried safely and repeatedly.

## 9. Existing project compatibility
No schema change, no migration, no existing row rewritten by the upgrade itself. Old projects keep the same `stageStatus` keys and "approved" appearance (entries now carry `inferred: true`). New fields are additive (`stageApprovals`, `productionPlanning`, `job.stale`). The generic stage-approve route keeps its behaviour (including starting Auto Production "prepare" for the screenplay stage) — see §12.

## 10. Security considerations
New routes are `requireRole("admin")`; unauthenticated → 401, other roles → 403 (LOCAL TEST with a stand-in gate, plus the **real** writer gate checked to have no rule for them; the "Production only" allow-list contains no `/api/production/` pattern, CODE). The project check is **existence only**, like every other `/api/production` route; per-project authorisation is Phase 4. No credentials or provider text are stored or returned (sanitiser tested). Status reads never write. The existing project GET still performs background writes of its own (pre-existing, unchanged).

## 11. Test results
- **Backend, complete suite (LOCAL TEST):** **887 passed, 0 failed, 0 skipped, 0 cancelled** (858 existing + 29 new), ≈ 189 s, local disposable database, mock providers, AI credentials removed from the test process, `DATABASE_URL` unset.
- **Frontend build (LOCAL TEST):** `vite build` succeeded, 102 modules (only the existing chunk-size warning).
- **Frontend smoke check (LOCAL TEST):** the new panel mounted in headless Chromium against a mocked backend: 11/11 checks in 5/5 runs (assumed-approval wording; Confirm offered instead of Prepare; stale job note instead of an old claim; visible progress with elapsed seconds; approver shown; sanitised failure with **Try again**; retry success; `GET` only on load; writes only on button presses; no page errors). The harness was a throwaway (not in the repo). This is **not** a test of the full app, login, or a real backend.
- **Performance note:** computing the content identity on each project GET took ≈ 21 ms for a 2.4 MB synthetic screenplay (46 × 12 scenes).
- **Not run:** anything against production; any real AI provider.

## 12. Remaining limitations and conflicting legacy behaviour (reported, not changed)
1. **Generic stage-approve route** (`POST /api/ai-movie/stages/screenplay/approve`) still starts Auto Production "prepare" after approval, while the repaired approve-all/last-beat paths deliberately do not (D-22). The two approval paths therefore differ; unchanged to avoid altering explicit Express behaviour.
2. **`POST /api/production/:id/blueprint/sync`** re-reads the screenplay with **no approval check** and can remap positional scenes; unchanged. Recommended to guard in Phase 4.
3. **Other writers of a screenplay approval** that store `{status:"approved"}` without an approver: conversion (`convertProject.js:149`), draft-from-screenplay (`draftFromScreenplay.js:21`), project creation from a pasted stage (`server.js` ~3950), the Akhada seed and the draft agent's self-approval. They count as *recorded, no approver* — a person cannot tell them from a click. Not changed.
4. The preparation **conflict** has no in-app resolution button in Phase 2; the deliberate re-read is the existing blueprint-sync route. A conflict-resolution flow belongs with permanent identity (Phase 5).
5. Content identity covers only the fields production reads; edits to other scene metadata do not mark an approval stale (by design).
6. The preparation action is a short deterministic database job, so progress is shown for the request only; its **result** survives a reload (status route + audit event).
7. The real cause of the earlier incident is **unverified** against production data; the owner-side diagnostics in `19` §6 remain the way to learn it.

## 13. Rollback
Nothing is committed or deployed. To discard the work locally: `git restore app/backend/drafts.js app/backend/screenplayAnalysis.js app/backend/server.js app/frontend/src/{App,AiMovieWriteAll,ProductionStudio}.jsx PROGRESS.md` and delete the new files (`stageApprovals.js`, `productionPreparation.js`, `screenplayApproval.js`, and the five `tests/*Phase2*`/new test files). If committed later and deployed, rolling back is a normal redeploy of the previous commit; **no data migration needs undoing** because stage records only gained optional fields (`approvedBy`, `approvedAt`, `contentIdentity`, `via`, `inherited…`) and audit rows were only added; older code ignores them.

## 14. Recommended Phase 3 scope (Blueprint and Shot Optimizer restoration)
Make the Blueprint and Shot Optimizer reachable again (dead entry points `App.jsx:9230`, `:14554`); decide how `runFinish` should treat Blueprint approval so plan approval/restore are not blocked in Express; add an approval guard (recorded approval) to `blueprint/sync`; keep paid generation separate from approval; test-first as in this phase.

---
## Addendum after the final review (see `22_PHASE_2_FINAL_REVIEW.md`)
The review found and fixed six smaller defects in this work (cross-site POST exposure on the two new routes, an unlocked confirmation race, a possible lingering advisory lock, a stale-message rule that could have hidden a real failure reason, secret-shaped literals in tests, and a race test that did not actually fail without its lock). **Numbers in this report are superseded where they differ:** the complete backend suite is now **889 passed, 0 failed, 0 skipped** (858 existing + 31 new; no existing test changed); the new tests are `stageApprovals` (8), `screenplayApprovalSync` (4), `productionPreparation` (16), `draftCopyJob` (3). The smoke harness is now preserved in `app/frontend/smoke/` with a README. Findings about the generic approval route, `blueprint/sync`, approval consistency and security are in `22`. One correction to the wording above: the approval paths still make one **pre-existing** text-AI call (asset extraction); everything Phase 2 added makes none.

