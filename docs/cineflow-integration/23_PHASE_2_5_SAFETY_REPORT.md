# 23 — Phase 2.5 Safety Report: security and production-data protection

**Date:** 2026-11-30. **Baseline:** Phase 2 checkpoint `abb5d9274e364b5a595bdf8a54ef725d57bc1454`. **State of the code:** implemented in the working tree, **not committed, not pushed, not deployed**, awaiting review.
**Verification levels:** **CODE** = read from source. **LOCAL TEST** = executed here against a disposable local test database with mock providers (network blocked in the tests). **LOCAL SERVER** = the real server process run briefly against a throwaway local database. **PRODUCTION** = checked against the deployed system — **none was done or possible.** No real browser, phone, AI provider or production database was involved at any point.

> **Cost statement (corrected after review).** This work adds **no automatic billable media generation**: approving a screenplay creates no picture, voice or video job and starts no Auto Production run. **Screenplay approval is nevertheless NOT cost-free:** the existing approval path still makes a **Gemini text-AI call** (the asset extraction, §4.2) that predates this phase, is unchanged, and is potentially billable. Only what Phase 2 and 2.5 *added* (recording the approval, registering production, writing guidance) makes no AI call. This is listed as release risk R6 in §10.

## 0. Repository verification (Task 1) — verified
Branch `feature/cineflow-integration`; local HEAD = `origin/feature/cineflow-integration` = `abb5d92`; the Phase 2 checkpoint was present; working tree clean at the start; `main` = `origin/main` = `eecd44b` (untouched, still untouched). Nothing was reset, discarded or overwritten.

## 1. Security repairs — application-wide cross-site request protection (Task 2)

### 1.1 What was wrong (CODE, plus the real server)
The login cookie is `SameSite=None; Secure` in production, because the page (Vercel) and the server (Render) are different sites. The browser therefore attaches it to a request made from **any** website, and CORS only decides who may *read* the reply. A POST with no JSON body is a "simple" request needing no permission, so a page on another site could make a logged-in admin's browser press body-less buttons — for example `POST …/storyboard/create-shots`, which starts paid text AI. (Text spend is exempt from the money limit, per Phase 1.) The server did nothing about it.

### 1.2 What real clients do (investigated before enforcing; CODE)
| Client | How it authenticates | What it sends |
|---|---|---|
| Web app on Vercel (and the Android shell, which loads the same Vercel address in a WebView, `capacitor.config.json` `server.url`) | **Session cookie** (`credentials: 'include'`, `App.jsx` patched `fetch`) | `Origin: <the Vercel address>` |
| Browsers that block third-party cookies (iPhone Safari, some WebViews) | **`Authorization: Bearer <session token>`** kept in local storage by the page (`App.jsx:112-160`); the server accepts it (`sessionToken.js`) | `Origin: <the Vercel address>`, no cookie |
| Server calling its **own** routes: Auto Production (`startAutoProduction`'s `api`) and the Auto Screenplay Agent (`draftPipeline.call`) — the only two | the user's session cookie, over loopback | **no Origin** |
| Event stream, downloads, Google OAuth return | `GET` | (not state-changing) |
The cookie wins when both a cookie and a Bearer header are present, so a request that carries the cookie is cookie-authenticated whatever else it carries.

### 1.3 The rule (`csrfGuard.js`, mounted in `server.js` right after `cookieParser()` and **before** the body parser, the session lookup and every route)
For every method except GET, HEAD and OPTIONS:
1. **Genuine internal call** (a secret that exists only in this process's memory, see `internalCalls.js`): allowed.
2. **`Origin` header present:** it must be **exactly** one of the configured trusted origins. `null`, other sites, other ports or schemes, look-alike hosts (`app.example.test.evil.test`, `evil-app.example.test`), an empty value: refused. This applies **with or without** a cookie (so an attacker also cannot force a login into their own account).
3. **No `Origin` and no session cookie:** nothing is cookie-authenticated, so nothing can be forged (login page, public routes, an explicit `Bearer`-only client). Allowed; protected routes still demand a login.
4. **No `Origin` but the session cookie is present:** **not assumed safe.** Allowed only if the browser itself says `Sec-Fetch-Site: same-origin` or `none` (a header page scripts cannot set). Anything else — including `cross-site`, `same-site`, or no header — is refused. A Bearer header does not excuse a request that also carries the cookie.
Not used, deliberately: `Referer` (can be stripped or absent) and any `X-Forwarded-*` header (client-controlled). No wildcard, suffix or pattern matching anywhere. Refusal is a `403 {code: "csrf_refused"}` written **before any database or provider work**; the log line carries method, path, origin text and reason, never cookies.

### 1.4 Configuration
Trusted origins = `FRONTEND_URL` (the same value CORS already allows) + `TRUSTED_ORIGINS` (comma-separated exact origins; add a bundled mobile shell's origin here if one is ever built). **Local development pages (`localhost:5173`, `127.0.0.1:5173`, `:4173`) are added only outside production.** Every entry is validated at startup: wildcards, paths, queries, credentials, `null` and non-web schemes are refused and the server will not start (it never silently trusts something wider). A trailing slash or default port is normalised. **Operational note:** `FRONTEND_URL` must equal the page's exact origin — it already must, or CORS would not work today.
**Consequence to know about:** a script or `curl` that sends the *cookie* with no Origin is now refused. Use `Authorization: Bearer <session token>` (accepted exactly as before).

### 1.5 Evidence
- **LOCAL TEST** (`tests/csrfGuard.test.js`, 9 tests): trusted origins work and reach the route; 9 untrusted/null/look-alike/empty origins × POST/PUT/DELETE and a paid-AI stand-in route are refused with **zero writes and zero AI calls**; untrusted origin refused with no cookie and with Bearer; cookie + no Origin refused unless `same-origin`/`none`; Bearer-only and credential-less requests pass; safe methods pass; internal calls pass and forged ones (guessed secret, label without secret, unknown initiator) are refused; configuration validation; and a **wiring test** that reads `server.js` and checks the guard sits after the cookie parser and before the body parser, the session lookup and the login route.
- **LOCAL SERVER** (the real `server.js`, throwaway database, since dropped): login POST from an evil origin → 403; from `null` → 403; the body-less paid-AI POST with a cookie and no Origin → 403; from an evil origin → 403; with forged internal headers → 403; from the trusted origin or with Bearer only → passes the guard (then fails on the empty scratch database, which proves the refused ones never reached it); CORS preflight from the trusted origin → 204 with the right `Access-Control-Allow-Origin`; a GET with an evil origin is not blocked (reads are CORS-protected); refusals logged without cookies.
- The two Phase 2 routes keep their own per-route Origin check as defence in depth.

## 2. Production data protection — the guarded re-read (Task 3)

### 2.1 What the old route did (CODE; details in `22` §4)
`POST /api/production/:id/blueprint/sync` required only an admin and an existing project. It overwrote scenes by **position**, deleted every dialogue line whose text changed, and the database **cascade-deleted** those lines' voice generations (approved ones too), prompts and shot-dialogue links; shots stayed attached to scene rows whose content had become a different scene. Auto Production called it at the start of two phases.

### 2.2 What it does now (`blueprintSyncGuard.js`; the old handler was removed from `blueprint.js`, so there is exactly one route and a test enforces that)
- **A recorded approval is required.** Pending, rejected, **inferred** and **stale** are refused (`409 approval_required`), with the approval's plain-language state. (Evaluated by the shared function in §3.)
- **Compare before writing, atomically.** The check runs *inside the analysis transaction*, after the project row is locked (`FOR UPDATE`) and before anything is written — so nothing can change between the check and the write. It also holds the **same per-project advisory lock as Prepare production**, so the two never interleave. A new test proves a preview that said "safe" is re-judged under the lock: while another request held the row, a shot and approved voice appeared, and the re-read then refused.
- **Protected scenes.** A scene is *protected* if anything depends on it: shots, generation units, exports, or — for each dialogue line a re-read would delete — voice generations (any, and approved ones counted separately), prompts, shot-dialogue links, timeline clips. If a re-read would rewrite or hide a protected scene, **nothing is written**; the answer is `409 sync_conflict` with the preview.
- **No override.** The request body and query string are ignored. `acknowledge`, `confirm`, `force`, `override`, `destructive`, `acceptLoss` do nothing (tested). Reconciling changed scenes that already have work waits for the permanent scene-identity phase.
- **Still works:** the first read (nothing exists yet, "initial"); an unchanged re-read ("unchanged", no row changes); **adding scenes** at new positions ("additive"); updating a scene that **nothing depends on** ("safe_update", only that scene changes). The legacy response shape is kept (`analyzed`, `summary`, `screenplayVersion`, `blueprintVersion`, …) plus `guarded` and `classification`.
- **Read-only impact preview** `GET /api/production/:id/blueprint/sync-preview`: classification; counts (unchanged / changed / new / gone); **positional-identity conflicts** (a different scene now sits where an existing scene was); per protected scene: shots (and approved), generation units, exports, dialogue lines that would be deleted, voices (and approved), prompts, shot-dialogue links, timeline clips, media files; totals. **Codes and counts only — never screenplay text.** It writes nothing, not even an audit row (tested).
- **Auto Production** treats `sync_conflict` and `approval_required` as `needs_attention` with `next: review_sync_conflict | confirm_approval` and a plain message, **once** — one call, nothing else started, no retry (tested for both phases that call the route).
- **Never deleted by this path** (LOCAL TEST, whole-database snapshots before and after a refused re-read): scenes, elements, shots, assets, approved voice generations, prompts, shot-dialogue links, media rows.

### 2.3 Behaviour you should expect (backward compatibility)
- An Express project whose screenplay was **edited after shots/voices/prompts exist** can no longer be re-read; "Create shot division" will stop with a clear message instead of silently remapping. Edits made **before** anything depends on a scene still synchronise.
- An old project with an empty approval record ("inferred") must be **confirmed once** (one button) before Production can be re-read or prepared.
- Unchanged: *what is rebuilt on a permitted re-read* — scene↔asset links and auto-detected issues are derived data and are still rebuilt.

## 3. Approval provenance (Task 4)

### 3.1 The types and how each is recorded (additive fields in the existing `stage_status` JSON; `status` stays `"approved"` so every reader keeps working)
| Type | Recorded as | Never has |
|---|---|---|
| Explicit human approval | `via: "approve"`, `approvedBy {id,name}`, `approvedAt`, content identity | — |
| Human confirmation of an old/stale approval | `via: "confirmation"`, `approvedBy` (+ `previous` for a stale one) | — |
| **AI-agent approval on behalf of a user** | `via: "agent"`, `initiator` (`draft_agent` / `auto_production`), `onBehalfOf {id,name}` | **`approvedBy`** |
| System-generated | `via: "system"`, `source` (`convert`, `creation`, …) | `approvedBy` |
| Trusted import | `via: "trusted_import"`, `source` (`upload`, `draft_from_screenplay`) | `approvedBy` |
| Inherited (draft copy) | original record + `inherited: true`, `inheritedFrom` | a new approver |
| Legacy recorded (before Phase 2) | no `via`; **no approver invented** | any approver |
| Inferred | derived on read (never stored as a real approval) | — |
| Stale | derived on read (recorded identity ≠ current content) | — |

### 3.2 Who is "the agent" — decided server-side, never by a client header
The Auto Screenplay Agent approves by calling the normal routes through a short-lived session **as the person** (`draftPipeline`, `server.js`). Phase 2 recorded those as the person's own approval. Now each internal call carries a **per-process random secret** (`internalCalls.js`), compared in constant time; only a request that proves it is an internal worker (and names a known one) is recorded as an agent's. **A header that merely says "agent" proves nothing** — tested with: no header, label only, wrong secret, right secret but unknown worker, and look-alike `X-Approved-By` / `X-Provenance` / `X-Agent` headers: all recorded as a person. The secret never leaves the process (not logged, not sent to a browser). A worker also **cannot press Confirm** (403, tested).
Writers updated: Approve all, approve a beat, the generic stage-approve route (provenance from the trusted check); conversion (`system/convert`); draft-from-screenplay (`trusted_import`); project creation, uploaded screenplays, seeds and story-bible approvals (`system` / `trusted_import`). A scan test confirms **no application file stores a bare `{status:"approved", feedback:null}` stage record any more**, and that no route reads the initiator header directly.

### 3.3 One shared evaluation (`evaluateScreenplayApproval`)
Returns the state, provenance, a **human-readable label**, and `satisfies {legacyGuards, production, destructiveSync}`:
- `legacyGuards` = exactly what the existing non-destructive guards have always accepted (`status === "approved"`) — **kept unchanged**, so nothing that works today stops working.
- `production` (Prepare) and `destructiveSync` (the re-read) need a **recorded** approval of a recognised kind: human, confirmation, agent-on-behalf, system, trusted import, inherited, legacy-recorded. **Not** inferred, pending, rejected, stale, or a record of a kind this version does not recognise.
**Backward-compatibility assessment for stricter rules on the existing guards — not enforced.** The guards are `spectacleDirector.js:229` (send directions to production), `server.js` writer context, the drafts dashboard label, and the draft agent's wait. Enforcing *stale* there would block people who tweak a screenplay after approving it (for example with the Dialogue Doctor) until they re-approve; the dashboard label would then disagree with stricter guards; and tests and the draft-agent mock write approval records without `via`. Recommendation: first show the new provenance label everywhere (done on the Production page and stage badges), then log-only for *stale* on those guards for a release, then enforce with a visible "re-approve" action.

### 3.4 Human-readable provenance in the UI
Production page: "Screenplay approval: **Approved by the Auto Screenplay Agent on behalf of <name> on <date>**", "…Confirmed by…", "Set by the system (converted from a Movie)", "Imported as the final screenplay", "Copied from the original project. Originally: …", "Approved before approvals were recorded (the approver is unknown)", "Assumed approved: an older project that never recorded an approval." Stage progress dots and the "approved" badges (including the screenplay stage) show the same wording as a tooltip and as small text.

## 4. Consistent Auto Production policy (Task 5)

### 4.1 Policy now in force
*Every approval path registers production through the safe, guarded Prepare mechanism, leaves the first-step Express guidance, never resets a later phase, and never starts billable media generation or Auto Production. (The approval path's existing text-AI asset extraction is unchanged and still runs: see §4.2.)*
- **Generic stage-approve route:** no longer calls the unguarded re-read directly and **no longer restarts Auto Production**; it uses the same `registerProductionAfterApproval` as Approve all / last beat (a mismatch with existing production is **reported, not applied**), and writes guidance.
- **Guidance preserved:** approval writes the same first-step message Express users always saw ("…Next, open the Storyboard Designer and press “Create shot division from screenplay”.", `next: create_shots`) — now from **all** approval paths (Approve all and last-beat previously left none). The text is a shared constant used by both Auto Production and approval (tested equal).
- **Later phases are never reset:** `canStartPhase` / `guidanceJob` (`autoProductionState.js`). Re-approving leaves a *waiting-for-shot-approval* job (`next: approve_shots`), a *finished* plan, a *needs-attention* or *cancelled* job exactly as they were (tested for each); explicit "Run again" and the explicit shots/finish buttons still work; the old "done stays done / fresh running is never started twice" rules are kept. `startAutoProduction` consults the same rule.
- **Billable media:** approval creates no generation rows (tested) and starts no picture, voice or video work; the new modules import no provider (static test).
- **What this does NOT prove:** the existing asset-extraction call (§4.2) is **potentially billable text AI that still runs on screenplay approval**. The tests replace it with a fake extractor, so the "no network call" assertions say nothing about it: the real call is neither exercised nor measured here.
- **Other callers kept:** project creation "Proceed" and screenplay-only upload still start the Auto Production *prepare* step (which now goes through the guarded re-read).

### 4.2 The asset-extraction text-AI call triggered by approval — documented, **not changed**, no AI call added (CODE)
- **What it is:** `generateAiMovieAssetExtraction` (`server.js`) — the "silent agent" that reads the story (and the screenplay) and rebuilds the project's list of characters, props, environments and other assets, which feeds the Production dossier and Image Studio.
- **Model and shape:** `gemini-3.5-flash-lite` (the app's cheapest text tier; it carries no per-agent upgrade tag); input = the whole flattened story + screenplay + any reference material; output capped at 16,384 tokens as structured JSON; up to **3 automatic retries** if the JSON is invalid.
- **When it runs:** on approval of **any** stage, on screenplay approval (Approve all / last beat, and the generic route), every 5th approved beat while the screenplay is being written, at project creation, on story-bible approval, and from the "analyze screenplay assets" step Auto Production's shots phase runs.
- **Cost:** it is metered into the usage ledger when providers are live and **text spend is exempt from the money limit** (Phase 1 finding). The actual price per run **cannot be stated here** (no live provider; prices unverified): it scales with the length of the screenplay (input) up to the output cap, and a feature-length screenplay is the large case. **Recommendation:** keep it (it is useful and the owner relies on it); consider showing its cost in the Money Meter and skipping it when nothing changed since the last extraction — both would be separate, approved changes.

## 5. Audit and legacy compatibility (Task 6)
- **Audited** (existing `production_audit_events`, no schema change; ids, kinds and counts only — tests assert no screenplay text, names or credentials): `screenplay_approval_confirmed` (actor, previous state, how) — written **in the same transaction** as the approval and only when something changed; `blueprint_sync_blocked` (`approval_required` or `sync_conflict` with counts, scene codes); `blueprint_sync_ok` (when a re-read changed something); plus the Phase 2 preparation outcomes.
- **Legacy placeholders preserved:** when an approval is recorded in a **previously empty** stage record, the other stages keep the "approved" look they have always had, as inferred placeholders (`via: "legacy_inferred"`, never counted as real approvals). Now done in **one atomic statement** on every path that writes one stage key (Approve all, last beat, generic route, confirmation, draft-from-screenplay); a non-empty record gets nothing added (tested).
- **Project access policy — unchanged.** Options for a later director decision (AI Movie routes currently have **no per-project access control**; writer roles have no rule for them, and every admin can open every project; `created_by` is informational):
  | Option | What it means | Notes |
  |---|---|---|
  | A. Keep: every admin sees every project | today | simplest; fine while admins are trusted co-owners |
  | B. Creator-owned | an admin sees projects they created, plus those shared with them | needs a share list; the All-projects board and person tabs already track creator |
  | C. Assigned collaborators | each project lists who may open it | most flexible; needs an assignment screen and a migration of existing projects (all visible to all until assigned) |
  | D. Role + project scope | e.g. "production manager for these projects" | richest; most to build and test |
  Whatever is chosen should be enforced in **one** gate that covers `/api/ai-movie` and `/api/production` (not per route), with tests for each role, and deployed with all existing projects visible to current admins so nobody loses access.

## 6. Files changed
**New (backend):** `csrfGuard.js`, `internalCalls.js`, `blueprintSyncGuard.js`, `autoProductionState.js`.
**Modified (backend):** `server.js` (guard + internal-call secret mounted; guarded route registered; generic approve route; provenance on every approval route; start rule), `stageApprovals.js` (provenance, labels, shared evaluation, atomic placeholder write), `productionPreparation.js` (provenance-aware status, audit writer, confirmation audited, workers cannot confirm), `screenplayApproval.js` (provenance, atomic write, guidance), `screenplayAnalysis.js` (a `beforeWrite` hook inside the transaction; element hashes in the preview), `blueprint.js` (hook passed through; the unguarded route handler removed), `autoProduction.js` (recognises a refused re-read), `convertProject.js`, `draftFromScreenplay.js` (system / trusted-import records).
**Modified (frontend):** `ProductionStudio.jsx` (provenance wording; conflict preview and guarded re-read; no override), `App.jsx` (provenance text on stage dots and badges), `smoke/main.jsx`, `smoke/run.cjs`, `smoke/README.md`.
**New tests (6 files, 42 tests):** `csrfGuard` (9), `approvalProvenance` (7), `blueprintSyncGuard` (12), `autoProductionPolicy` (7), `approvalWriters` (4), `approvalAudit` (3).
**Modified tests (both are my own Phase 2 files):** `tests/phase2Fixtures.js` (added helpers only) and **one assertion in `tests/screenplayApprovalSync.test.js`** — it had asserted that approving leaves the Auto Production job record `null`; Task 5 deliberately leaves first-step guidance there, so the assertion now says what it always meant ("Auto Production is not started": the job is not running and is only the first-step guidance). **None of the original 858 test files was modified.**
**Docs:** `PROGRESS.md`, this report.

## 7. Regression tests and results (LOCAL TEST)
Required coverage → where it is tested:
| # | Requirement | Test |
|---|---|---|
| 1 | Cross-site state-changing requests rejected | `csrfGuard` (all methods, many origins, before any write/AI call) |
| 2 | Legitimate authenticated clients keep working | `csrfGuard` (trusted origin, Bearer, no-credential, internal) + LOCAL SERVER run |
| 3 | Unapproved screenplay sync blocked | `blueprintSyncGuard` (pending, rejected, inferred) |
| 4 | Stale approval cannot authorise it | `blueprintSyncGuard` (stale) |
| 5 | Changed dialogue cannot delete approved voices | `blueprintSyncGuard` "5/6/13" |
| 6 | Prompts and shot associations intact | same |
| 7 | Positional conflicts cannot silently remap | `blueprintSyncGuard` "7." + preview |
| 8 | Concurrent sync and preparation safe | `blueprintSyncGuard` (lock-holder race; 4-way concurrent; no lock left) |
| 9 | Agent approval not misrepresented as human | `approvalProvenance` "9." |
| 10 | Client headers cannot fabricate provenance | `approvalProvenance` "10.", `csrfGuard` internal |
| 11 | Re-approval does not reset later jobs | `autoProductionPolicy` |
| 12 | Express guidance functional | `autoProductionPolicy`, existing `autoProduction` tests |
| 13 | Data unchanged on conflict | `blueprintSyncGuard` (whole-snapshot equality) |
| 14 | Confirmation and blocked sync audited | `approvalAudit`, `blueprintSyncGuard` |
| 15 | No **new** paid AI calls | network blocked in every test; static no-provider-import test. **Not covered:** the existing approval-time asset extraction is faked in these tests (see §4.2, R6) |
**Mutation checks** (a rule is removed and the tests must fail): disabling protected-scene detection failed 5 tests; disabling the approval check failed the approval test; (from Phase 2.5 work) removing the confirmation row lock fails the deterministic race test.
**Test-first evidence:** each new file was run before its implementation existed and failed (missing modules); the real-code defects were reproduced in Phase 2/2.5 reviews.
**Complete backend suite:** **931 passed, 0 failed, 0 skipped, 0 cancelled** (889 at the Phase 2 checkpoint + 42 new), ≈ 199 s, local disposable test database, mock providers, AI credentials removed from the test process, `DATABASE_URL` unset.

## 8. Frontend build and smoke-test results (LOCAL TEST)
`vite build`: succeeds, 102 modules (only the pre-existing chunk-size warning). Preserved smoke harness (`app/frontend/smoke`, `node smoke/run.cjs`): **17 of 17 checks, three consecutive runs** — two scenarios against a mocked server (assumed approval → confirm → failed prepare → retry; and a conflict with an automatic worker's approval, the protected-scene preview, and a refused re-read with no override offered). It does **not** test the real backend, login, other pages, styling, other browsers or phones.

## 9. Backward compatibility (summary)
No schema change, no migration; all new stage fields are optional and ignored by older code. Existing guards keep accepting exactly what they accepted. Phones and the web app are unaffected (same page origin). **Things that behave differently:** (a) cookie-authenticated requests with no Origin are refused — use Bearer for scripts; (b) a re-read of an edited screenplay is refused when it would touch dependent work, and an old project needs one Confirm; (c) the generic approve route no longer restarts Auto Production or re-reads over existing production (it reports a mismatch); (d) approval records now carry provenance, so old records without it show as "approver unknown".

## 10. Unresolved release risks (honest). Production deployment is NOT authorised.
Each item below is unresolved at this checkpoint. None was fixed by Phase 2.5 unless stated.

**R1 — State-changing GET endpoints.** The cross-site guard covers only POST/PUT/DELETE-type requests. A `GET` can still change data, and some can start AI work. **Verified example (CODE):** `GET /api/ai-movie/projects/:id` self-heals stuck beats (a write) and starts background AI fills — `backfillAiMovieCharacterDialogueBriefsIfMissing` (calls `generateAiMovieCharacterDialogueBriefs`) and `fillAiMovieSceneCardsIfMissing` — when briefs or scene cards are missing. With the `SameSite=None` cookie, a cross-site page could trigger such a GET (for example through an image request); this was **not tested in a browser**. No audit of all GET routes was done, so **other** state-changing GETs may exist. Needs: an audit of every GET that writes or calls AI, and a decision to move those to POST or guard them.

**R2 — Raw database error exposure.** The real-server run returned raw database messages to the caller, for example `{"error":"relation \"users\" does not exist"}` from the login route and `…"sessions" does not exist` from the session lookup. Pre-existing; **not changed**. Needs: a generic message for unexpected errors with the detail kept in server logs (and sanitised). The new routes use sanitised messages; the rest of the app does not.

**R3 — CORS and real browser/mobile compatibility.** (a) CORS allows only `FRONTEND_URL`, while the new write guard also honours `TRUSTED_ORIGINS`; the two lists can drift. (b) **Nothing was tried in a real browser, iPhone, Android WebView or the deployed Vercel/Render pair**; the statements about those clients come from reading the code and `capacitor.config.json`. (c) The guard is **enforcing, not report-only**: if `FRONTEND_URL` on Render is not byte-for-byte the page's origin (a trailing path, `www.` variant, preview-deployment address), legitimate writes would be refused. Cookie-authenticated requests with no Origin are also refused (scripts must use Bearer). (d) Local-development origins (`localhost:5173` and similar) are trusted **only when `NODE_ENV` is not `production`**; the deployed server must have `NODE_ENV=production` (the cookie's `Secure`/`SameSite=None` setting already depends on it, but this was not verified on Render). Needs, before any deployment: confirm the exact production origin and `NODE_ENV`; consider a temporary log-only mode; test on real devices; align CORS with the same list.

**R4 — Project-level authorisation.** Unchanged and unresolved. AI Movie and Production routes check only the role and that a project exists; every admin can open every project; `created_by` is informational. The four policy options are in §5 and need a director decision.

**R5 — Legacy placeholder approval eligibility for downstream operations.** Two kinds of old, unprovenanced approvals remain: (a) **`legacy_recorded`** screenplay approvals (a record with no `via`, written before approver recording) are treated as **authorising** Prepare and the guarded re-read even though the approver, and whether it was a person, the system or an agent, cannot be known; (b) **`legacy_inferred` placeholders** written for the *other* stages (so an old project keeps its "approved" look) carry `status: "approved"`, so any consumer that checks only `status` — including the front-end stage chain — treats them as approved, although the evaluation function classifies them as inferred. The existing guards still accept all of these by design (compatibility). Needs a decision on whether `legacy_recorded` should require one Confirm before destructive or production operations, and an inventory of every consumer of those placeholders.

**R6 — Existing approval-triggered Gemini asset extraction and its cost.** See §4.2. It runs on screenplay approval (and on approval of any stage, and in other situations), sends the whole story and screenplay to `gemini-3.5-flash-lite` with up to three retries, and is **potentially billable**; its real cost is **unmeasured** (no live provider here) and **text spend is exempt from the money limit** (Phase 1). It is unchanged by this phase; the tests fake it. Needs: measurement on a real project, and a decision on showing it in the Money Meter and skipping it when nothing changed.

**R7 — The unverified production issue (67 shots versus zero).** The real cause of the original screen remains **unverified against production data**. Phases 2 and 2.5 fixed the code-level causes found by reading (missed approval hooks, invented approvals, stale job messages, draft-copy state, no preparation action, silent failures, an unguarded re-read) and **no claim is made that any real project is repaired**. Needs: the owner-side diagnostic queries in `19` §6.

**R8 — Production backup and rollback verification.** **Not done.** Still unknown (Phase 1 blockers, unchanged): the hosted PostgreSQL version, Supabase backup and point-in-time-recovery availability, Render's rollback availability, and a rehearsed restore of a real dump into a scratch database. Phase 2.5 needs no schema change, so a code rollback is a redeploy of the previous commit, but **that has not been verified on Render** and no restore rehearsal has been done. Needs: the owner-side steps in `19` §5.

**Other limits (not release blockers, kept from the earlier list):**
- `SameSite=None` stays (the two-site deployment needs it); the guard is what protects it.
- The internal-call secret is per process; if several instances ever run, internal calls still go to `127.0.0.1` (the same process), but any future change to call another instance would need a shared secret deliberately.
- Changed scenes that already have shots, voices or prompts cannot be updated until the permanent-identity phase; the preview explains what is blocked.
- Cinematic-direction and Blueprint approvals made by Auto Production are not provenance-tagged (they are not stage approvals).

## 10b. Disclosures (kept in full; extended after review)
**Disclosure — a stray local server start (original text, unchanged):** while checking identifiers I ran a command that imported `server.js`, which started the server for a few seconds against the sandbox's **local development database** (not production, not the test database; `DATABASE_URL` is unset in this sandbox). Its start-up is idempotent schema work; I stopped it at once and confirmed the port closed. Everything after that used a throwaway database and role that I created and dropped.
**What was checked afterwards (read-only, added at review):** the local development database `filmmaking_app` has **85 tables and zero rows in total**; PostgreSQL's cumulative counters for that database show **0 inserts, 0 updates, 0 deletes**; no table has a row with a `created_at`, `updated_at`, `started_at` or `finished_at` in the last six hours. So **no persistent data change was identified.** What cannot be proven: start-up runs idempotent schema statements (`CREATE … IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`), which leave no row trace and are not counted by those counters, so whether any table, column or index was added **cannot be determined**; the table count equals the test database's. The development database is local to this sandbox and empty, so nothing was lost either way.
**Other disclosures that still stand:** the later real-server checks used a throwaway database and role (`p25smoke`), created and dropped within the session; the full backend suite and every test used the disposable local test database with AI credentials removed from the test process.

## 11. Recommended Phase 3 scope (Blueprint and Shot Optimizer restoration)
Restore access to the Blueprint and Shot Optimizer (`App.jsx:9230`, `:14554`) now that the re-read is guarded; decide how `runFinish` treats Blueprint approval so plan approval and restore are no longer blocked in Express; show the new provenance on the Blueprint's approval; make the Blueprint screens use the preview and the guarded re-read (never a raw sync). Before or inside Phase 3: align CORS with the trusted-origin list, audit mutating GETs, and decide the project-access policy (§5).

## 12. Final Git status
Branch `feature/cineflow-integration`, HEAD `abb5d92` (unchanged), `origin` matches; `main` = `eecd44b` (untouched). Working tree: the Phase 2.5 changes listed in §6, **uncommitted and unpushed**, as instructed. No merge, no deployment, no change to Vercel, Render or Supabase.
