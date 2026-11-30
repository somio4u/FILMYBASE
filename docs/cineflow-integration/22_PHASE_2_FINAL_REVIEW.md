# 22 — Phase 2 Final Review and Checkpoint

**Date:** 2026-11-30. **Scope:** the complete Phase 2 change set (modified and untracked files), reviewed before it was committed to `feature/cineflow-integration`.
**Verification levels:** **CODE** = read from source. **LOCAL TEST** = executed here against a disposable local database with mock providers. **PRODUCTION** = checked against the deployed system (**none was done or possible**). Nothing below has been verified in a live browser against the real app, a real backend, a real database or a real AI provider.
**Not done, by instruction:** no production access, no paid AI, no schema change or migration, no deployment, no CineFlow work, no Phase 3 work. The routes described in sections 3 and 4 were **inspected, not modified**.

## 1. Implementation review findings
**Verdict:** no critical defect in the Phase 2 implementation. The review found six smaller defects in my own work; all are fixed, each with a test, and the complete suite was re-run afterwards (889 tests).

| # | Finding in my own Phase 2 work | Severity | Resolution |
|---|---|---|---|
| 1 | The two new POST routes (`prepare`, `confirm-approval`) could be called cross-site: the login cookie is `SameSite=None` and a POST without a JSON body is a "simple" request that needs no CORS permission (see §5) | High for those routes | Fixed: a state-changing request whose `Origin` names another website is refused (403); requests with no Origin, and the real site, work. LOCAL TEST covers evil origin, `null` origin, real origin, no origin. |
| 2 | `confirmScreenplayApproval` read and wrote the approval without a lock; two people pressing Confirm at once could overwrite the first approver | Medium | Fixed: runs in a transaction holding the project row lock. The test is deterministic (holds the lock in another transaction, shows Confirm waits, then sees the other record) and **fails when the lock is removed** (mutation-checked). My first version of this test passed even without the lock; it was replaced. |
| 3 | If releasing the preparation advisory lock failed, the connection would have been returned to the pool still holding it, blocking later preparation of that project | Low | Fixed: such a connection is destroyed, never reused; a test asserts no preparation lock remains after concurrent runs. |
| 4 | **Regression I introduced:** `describeAutoProductionJob` treated any non-running job as stale when a project had no scenes, so a *failed* job's real reason ("Adu could not read the screenplay…") would have been replaced by the generic "earlier run" text | Medium | Fixed: only messages that claim readiness (`waiting_for_you`, `done`) can be marked stale; failure / needs-attention / cancelled messages are shown exactly as stored. Test added. |
| 5 | Sanitiser tests contained secret-shaped literals (a Google-key-shaped string, a database URL with a password). They were fake, but could trip secret scanners or push protection | Low | Fixed: built at run time in the tests; no key- or password-shaped literal remains in the repository (scan: 0 hits). |
| 6 | The first draft of the "concurrent preparation" test would have passed without the advisory lock | — | Already caught by mutation in Phase 2 (4 requests "prepared" instead of 1 when the lock was removed). |

**Checked and found sound (CODE + LOCAL TEST):**
- *No overwrite, deletion or silent remapping of approved production data by the new code.* `prepareProduction` runs `analyzeScreenplay` only when **zero** production scene rows exist for the project (so there is nothing to overwrite; element rows cascade with scenes, so none can exist either); the repair path only inserts a missing version record and draft Blueprint; every other outcome (`already_prepared`, `conflict`, `blocked`, `blocked-by-approval`) writes nothing except, for a conflict, one audit row. Tests prove assets, approved generations and scenes are byte-identical, including through the partial-repair path.
- *Transactions:* preparation is deliberately several small steps; a crash between them leaves "partial", which the same action repairs. Confirmation is a single transaction. Concurrency: one advisory lock per project for preparation, the project row lock for confirmation, plus the analysis routine's own `FOR UPDATE`.
- *The verbatim move:* `git diff` shows `server.js` lost the three approval functions and gained a wiring block; behaviour is preserved apart from the intended repairs; the 858 existing tests pass unmodified (0 existing test files changed).
- *Draft copy:* only `auto_production_job` and `stage_status` handling changed; no production table is copied; a test proves the original row and its production data are unchanged.
- *Frontend:* changes are additive (a panel, two notices, a tooltip); the build passes; the panel is read-only on load.

**Limitations found but deliberately not changed (pre-existing or out of scope):**
1. **The approval paths still make one text-AI call that existed before Phase 2** (`extractAssets`, the silent asset-list refresh, in `complete()`). My additions (approval record, production preparation) make **no** AI call, but the statement "approval makes no AI call" would be false. D-22 ("register production information only") is satisfied for what Phase 2 added.
2. When a legacy project's `stage_status` is `{}`, the approve-all path and the generic stage-approve route write only the one stage key, which makes the other stages look "not started" on screen (the old rule treats only an *empty* record as "all approved"). Pre-existing, unchanged; the new Confirm action avoids it (it also writes the other stages as `legacy_inferred`). CODE-read; not reproduced in a test.
3. `complete()` fires the asset sync without waiting and then prepares production, so assets extracted a moment later may not be linked to scenes until the next read. The legacy route has the same ordering.
4. Confirmation is recorded in `stage_status` (approver, time) but writes no separate audit event.
5. A healthy, existing project whose screenplay was edited after Production was prepared will now show the "conflict" notice (truthful; there is no in-app resolution button until Phase 3/5).
6. A legacy screenplay containing a beat with zero scenes is reported `pending`, not `inferred`, so it cannot be confirmed (use Approve all).
7. `describeStageApprovals` hashes the whole screenplay on each project load: ≈ 21 ms for 2.4 MB (LOCAL TEST, synthetic).

## 2. Approval consistency findings
**Consumers (CODE).** Every existing production guard checks only `stage_status.screenplay.status === "approved"`: `spectacleDirector.js:229` (used by *send directions to production*, `:468`, and the analysis context `:317`), `server.js:21890` (writer context), `drafts.js:123` (dashboard), `draftAgent.js:932`, and the auto-start in project creation (`server.js:4051`). **None checks who approved, how, or whether the screenplay changed since.** The new `prepareProduction` is stricter (recorded, not stale).

**Writers (CODE) and what each type satisfies:**

| Approval type | Created by | Satisfies existing guards (raw status) | Satisfies Phase 2 preparation |
|---|---|---|---|
| Explicit human approval, recorded with approver | Approve all, last beat, generic stage-approve route (now record approver/time/identity); Confirm button | yes | yes |
| Human approval, pre-Phase-2 record (no approver) | the same routes before Phase 2 | yes | yes (recorded, approver unknown, none invented) |
| **AI-initiated approval under a human session** | the Auto Screenplay (draft) agent: it opens a short-lived session **as the person** and calls `/stages/screenplay/approve-all` and `/beats/:i/approve` (`server.js:22028`, `draftAgent.js:939, 958, 904`); Auto Production approves cinematic directions (`autoProduction.js:91-96`) and the Blueprint (`:137`) the same way | yes | yes — **and with Phase 2 it is now recorded under the human's name** |
| **System-generated** | `convertProject.js:149` (Movie → AI Movie), `draftFromScreenplay.js:21`, project creation from pasted content (`approvedStageStatusUpTo`, `server.js:3950`), seeds (`server.js:8140`), screenplay-only uploads (`server.js:7475`), story-bible approvals (`aiMovieStory.js`) | yes | yes — recorded with no approver and no marker of how |
| Inherited | draft copy (`drafts.js`) | yes | yes (flagged `inherited`; original approver kept as history) |
| Inferred legacy (empty `stage_status`) | no writer: derived on read | **no** (status is absent) | **no** |
| Stale (recorded identity ≠ current content) | derived on read | **yes — the old guards do not look at identity** | **no** |
| Rejected / pending | request-changes / waiting | no | no |
| Beats approved by "write the whole screenplay" | `autoApproved: true` on the beat | stage not approved, so no | no (and not "inferred") |

**Can anything bypass the intended safeguard?** Yes, by design or by omission: conversion, creation, draft-from-screenplay, seeds and uploads write `approved` with no human click (an uploaded or converted screenplay is treated as final); the draft agent approves on the person's behalf; and a **stale** approval still passes every old guard. None of these can be distinguished from a human click afterwards — and the draft agent's approvals now carry the human's name (a new misattribution risk created by Phase 2's approver recording).

**Recommendation (narrow, backward compatible; not implemented):**
1. Add `via` (and, for agent calls, `initiator: "agent"` plus the person it acted for) at every writer, using the existing `approvalEntry`. Keep `status: "approved"` so every existing reader keeps working. `approvedBy` means "a human clicked or confirmed"; agent and system writers record `via` instead.
2. Mark agent calls with a request header (for example `X-Initiated-By: agent`) set in `draftPipeline.call` (`server.js:22028`) and `startAutoProduction`'s `api` helper; the approve routes read it. Older callers simply omit it.
3. One shared function ("is the screenplay approved for production?") replaces the five raw checks. Start in **warn-only** mode for *stale* (log, don't block), then enforce.
4. Policy: human, confirmation, agent-on-behalf (opt-in per project), and an explicit list of trusted imports (`convert`, `import`, `seed`, `draft_from_screenplay`) satisfy production guards; an unknown `via` on a new record does not; absent `via` = legacy recorded (unchanged).
5. Write the legacy placeholder entries (`legacyStageEntries`) in every writer that writes one stage key into an empty record.
**Backward-compatibility risks:** enforcing *stale* would stop people who edit a screenplay after approving it (for example through the Dialogue Doctor) until they re-approve, so it needs a visible "re-approve" action first; dashboards that label drafts "approved" would start disagreeing with stricter guards; test fixtures and the draft-agent mock write approval entries without `via`; showing "approved by agent" changes what owners see.

## 3. Generic Auto Production route findings
**Why they differ.** The generic route (`POST /api/ai-movie/stages/:stage/approve`, `server.js` ~7673) was written first: it calls `onScreenplayApproved` and then starts Auto Production "prepare" (also at project creation, `:4051`, and screenplay-only upload, `:7479`). Approve-all and last-beat approval were built later and never called either. D-22 deliberately keeps the repaired paths from starting Auto Production.

Answers (CODE; no live provider was called):
| Question | Answer |
|---|---|
| Does "prepare" invoke paid **text** AI? | **No.** `runPrepare` (`autoProduction.js:38-44`) makes one call: `POST /blueprint/sync`, then sets the job to "waiting for you". The sync is `onScreenplayApproved` (parse screenplay, record version, open a draft Blueprint); the modules involved import no provider (`blueprint.js`, `screenplayAnalysis.js`, `production.js`, `shots.js`). |
| Paid **image/video/audio**? | **No.** Those only start through `POST /api/production/:id/generate` (`generations.js start()`), which prepare never calls. |
| Can it auto-approve creative work? | **Prepare: no.** The *other* phases can: "shots" approves every pending cinematic direction and sends it on (`:91-96`); "finish" approves the Blueprint (`:137`). Both start only from explicit actions — the Create-shot-division button (`server.js:7601`), "Run again" (`:7587`), or approving the last scene's shots when a job is waiting for it (`:22074`). **Approval never starts them**, in any approval path. |
| Can repeated approval duplicate work? | **No duplicate rows** (unique keys, idempotent analysis). **But it can reset state:** `startAutoProduction` skips only if the job is `done` or running within 15 minutes; otherwise it rewrites the job (`status: running`, `message: null`, `next: null`). Re-approving the screenplay after shot division therefore **erases the "waiting to approve shots" marker**, so approving the last scene no longer auto-starts "finish". |
| Do Express users depend on it? | **Yes, for guidance:** the status strip (`App.jsx:7252`) shows the job message, including "Next, open the Storyboard Designer and press Create shot division". Nothing else depends on the prepare run itself, because the generic route has already done the registration. The shots phase also calls `blueprint/sync` first (see §4). |

**Recommended policy (not implemented).** *Approval registers production information (free, guarded, idempotent) and records the outcome. Auto Production's paid or auto-approving phases only ever start from an explicit button.* Concretely: make every approval path call `registerProductionAfterApproval`; replace "start prepare" with writing a **history-only** job record from the preparation outcome (`phase: prepare`, `status: waiting_for_you`, `next: create_shots`, same shape the strip already reads) and **only when no later-phase job exists**, so re-approval cannot reset a shots/finish job. Express users keep the same guidance strip; nothing paid starts. This needs your approval because it changes the generic route.

## 4. Legacy Blueprint synchronisation risks (`POST /api/production/:id/blueprint/sync`)
`blueprint.js:281` → `onScreenplayApproved` → `analyzeScreenplay`. Findings (CODE):
| Question | Finding |
|---|---|
| Bypass screenplay approval? | **Yes.** Only `requireRole("admin")` and "project exists". Any approval state, including pending, rejected, stale or inferred, can call it. Auto Production calls it too (prepare, and the start of the shots phase). |
| Remap existing scenes? | **Yes, positionally.** A scene is matched by `source_key` = `b{beat}s{scene}` (`screenplayAnalysis.js:197-232`). The existing row is **overwritten in place** with whatever scene now sits at that position (heading, content hash, order, estimate; `revision + 1`), keeping its id and code (`SC003`). Shots stay attached to that row by id even though the content is a different scene. |
| Affect approved shots or assets? | **Shots:** untouched but may now describe the wrong scene; scenes absent from the screenplay are only hidden (`in_latest = false`, never deleted). **Assets:** `production_assets` untouched, but every scene↔asset link is deleted and rebuilt (`:280` onward). **Dialogue lines:** a line whose text hash is no longer present is **deleted** (`:265`), and the foreign keys **cascade** (`production_generations.element_id`, `production_prompts`, `production_shot_dialogue` all `ON DELETE CASCADE`; timeline clips are set to null). **So re-reading an edited screenplay can delete the voice generations — including approved voices — and prompts of every changed line.** (Foreign keys read from the local schema, which the app creates the same way.) |
| Invalidate existing Blueprints? | No. A new screenplay *version* is recorded and the open Blueprint is left alone; the manifest later reports older work as stale (documented in `blueprint.js:105-108`). |
| Create duplicate production information? | Prevented: `UNIQUE (project_id, source_key)` and `(project_id, code)`, and the version/blueprint helpers retry on a unique violation. |
| Concurrent calls? | Safe from duplicates: `analyzeScreenplay` locks the project row `FOR UPDATE`, so two calls run one after the other; the second finds nothing to change. Each still re-runs the whole analysis. |
**Safest repair (not implemented; the route is untouched):** (1) require a *recorded* approval (the same `describeStageApprovals` rule); (2) before writing, compare the screenplay with Production using the existing dry-run (`previewScreenplayScenes`) and, if Production already has scenes and anything differs, answer **409 "needs review"** with the counts **and the impact** (lines that would be deleted, approved voice generations and prompts that would cascade, shots on changed scenes) unless the request carries an explicit acknowledgement tied to that exact comparison; (3) take the same per-project advisory lock; (4) write an audit event; (5) make Auto Production treat that 409 as "needs your attention" rather than a failure or a silent remap. Later (Phase 5), replace cascade-delete with "mark the voice stale". **No positional identity migration is proposed or performed.** Back-compat risk: the shots phase would stop and ask after an edited screenplay instead of silently re-reading it, which changes current Express behaviour and needs your approval.

## 5. Security findings (new endpoints and the surrounding system)
| Check | Result |
|---|---|
| Authentication | `GET /preparation`, `POST /prepare`, `POST /confirm-approval` use `requireRole("admin")`: no login → 401, other roles → 403 (LOCAL TEST with a stand-in gate; the real gate is the same function). |
| Role restrictions | Writer logins: the real `matchWriterRoute` has **no** rule for these paths, so the writer gate returns 403 (LOCAL TEST). "Production only" logins: its allow-list contains no `/api/production/` pattern (CODE). Other non-admin roles are refused by `requireRole`. |
| Project access policy | Existence-only (404 for unknown). **This matches today's behaviour, not necessarily the intended policy.** CODE evidence: AI Movie routes have **no per-project access control at all** — writer roles have zero rules for them (0 matches in `writerAccess.js`), and every admin can open every AI Movie project; `created_by` is used for display and tracking only. I have **not** assumed all administrators should be unrestricted; that is a policy decision for you (see §8). |
| Request validation | project id must be a positive integer (400), unknown → 404; the routes read no body; status values come from a fixed set. |
| CSRF | **Exposure found, app-wide, partly fixed.** The session cookie is `SameSite=None; Secure` in production (`server.js:1770-1772`) because the page and the server are on different sites; CORS (`:1471`) only controls who may *read* responses. A cross-site POST with no JSON body is a "simple" request: the browser sends the cookie and the server acts, even though the attacker cannot read the reply. JSON-body POSTs are protected (they need a preflight, which CORS refuses for other origins). **My two new routes had this exposure and are now protected by an Origin check** (§1 #1, LOCAL TEST). **Every other body-less or non-JSON POST in the app still has it** — for example `POST /api/ai-movie/projects/:id/storyboard/create-shots` takes no body and starts the Cinematic Director and shot cutting (paid text AI; text spend is exempt from the money limit, per Phase 1). Not tested in a live browser (CODE-level reasoning). |
| Concurrent request handling | Advisory lock (prepare), row lock (confirm), existing `FOR UPDATE` in analysis; deterministic test for confirm; no lock left behind (tested). |
| Error sanitisation | Errors shown or stored pass through `sanitizeError` (URLs/connection strings, bearer tokens, key-shaped strings, `password=`/`token=`/`secret:` pairs, 300-character cap); tested. It is **pattern-based and best-effort**: it cannot recognise a secret in a format it does not know, so unexpected errors are mapped to a generic message at the route level. |
| Audit logging | Preparation outcomes (ok / failed / conflict) are stored in `production_audit_events` with the actor. **Confirmation is recorded in `stage_status` but writes no audit event**, and blocked attempts are not logged (recommendation). |
| Credentials in responses | None: responses carry ids, counts, statuses, the approver's display name (admins only) and fixed or sanitised messages. Scan of all changed and new files: only run-time-built fake strings, no real credentials. |
**Critical vulnerability?** Nothing critical in the Phase 2 code. **One pre-existing, application-wide issue deserves an earlier fix than the Phase 4 slot:** the missing cross-site-request protection (above). A small global middleware that refuses state-changing requests whose `Origin` is not the site would close it for every route without touching any of them; the same check already protects the two new routes. This is reported now as you asked; I have not changed anything outside the two new routes.

## 6. Frontend smoke-test reproducibility
Recovered and preserved in the repository as `app/frontend/smoke/` (`README.md`, `main.jsx`, `index.html`, `vite.config.js`, `run.cjs`, `.gitignore`): run `node smoke/run.cjs` from `app/frontend`. It builds the page with the frontend's own Vite, serves it locally, drives headless Chromium and prints PASS/FAIL (exit 0 = all passed); screenshots go to a temporary folder. **No dependency was added**; it needs Playwright already available to Node (preinstalled in this sandbox; the README says how to provide it elsewhere). LOCAL TEST: **11/11 checks, three consecutive runs from the repository location** (and 5/5 earlier). It verifies the panel's wording, button choices, progress text, failure and retry handling and that opening the page performs no write. It does **not** verify the real backend, login, the rest of the app, styling, other browsers or phones — see the README.

## 7. Remaining blockers
1. **Production verification of everything above** (and the real cause of the original "67 shots versus zero" screen) is impossible from here; the owner-side diagnostics in `19` §6 are still needed.
2. **Policy decisions needed** (section 8): approval taxonomy, generic-route policy, `blueprint/sync` guard, project-access policy, cross-site protection timing.
3. The conflict notice has no resolution button; the safe resolution depends on Phase 3 (Blueprint access) and Phase 5 (identity).
4. Not run: any real provider, any live browser test of the whole app.

## 8. Recommended corrective actions (each needs your approval; none is implemented)
1. **Cross-site protection, app-wide (recommend before Phase 3):** one middleware refusing state-changing requests whose `Origin` is present and not the site. Small, testable, no route changes. (Highest-value fix found in this review.)
2. **Guard `blueprint/sync`** as in §4 (approval + dry-run diff + impact report + lock + audit), and make Auto Production treat a refusal as "needs attention".
3. **Approval policy** as in §2: record `via`/`initiator` everywhere, mark agent calls, one shared "approved for production" function, warn-only for *stale* first.
4. **Generic route policy** as in §3: same registration everywhere; history-only job record; never reset a later-phase job.
5. **Project access policy:** decide whether admins are unrestricted or tied to creators/assigned collaborators, then enforce through **one** gate for `/api/ai-movie` and `/api/production` rather than per route.
6. Audit event for confirmation; log refused attempts.
7. Apply the legacy placeholder entries in every writer that writes one stage key into an empty record.

## 9. Recommended Phase 3 scope (Blueprint and Shot Optimizer restoration)
As roadmap-approved: make the Blueprint and Shot Optimizer reachable again (`App.jsx:9230`, `:14554`), and decide how `runFinish` should treat Blueprint approval so plan approval and restore stop being blocked. **Add, as its first items, the `blueprint/sync` guard (§4) and the generic-route policy (§3)**, because the Blueprint screens call the same route and will otherwise expose the remap and cascade-delete behaviour more widely. Keep paid generation separate from approval; test-first as in Phase 2. The cross-site fix (§8.1) is small enough to ship before or inside Phase 3 — your call.

## 10. Git checkpoint status
- **Branch:** `feature/cineflow-integration`. Parent of the checkpoint: documentation commit `2cbc4a1` (already pushed).
- **Included:** the new modules (`stageApprovals.js`, `productionPreparation.js`, `screenplayApproval.js`), the repaired `server.js`, `drafts.js`, `screenplayAnalysis.js`, the three frontend files, the five new test files, `PROGRESS.md`, the Phase 2 implementation report (`21`), this review (`22`), and the smoke-test harness (`app/frontend/smoke/`).
- **Verification before the commit:** complete backend suite 889/889 (LOCAL TEST); frontend build OK; secrets/private-data scan clean; no existing test modified; `main` untouched at `eecd44b`.
- **Not done:** no merge, no deployment, no change to Vercel, Render or Supabase.
- **Commit hash and push result:** reported in the final message of this phase (a document cannot contain its own commit hash).
