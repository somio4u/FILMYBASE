# Phase 2.6 — Security and release safety report

Branch `feature/cineflow-integration`, starting from `c49a9b188aacd7756c1ebba7919649f41fbd8b29` (Phase 2.5 checkpoint `213216b…`; `main` untouched at `eecd44b`).
**Status: written, tested locally, NOT committed, NOT pushed, NOT deployed.** Waiting for your review.

## 1. The short version

| Risk (from doc 23 §10) | State after this phase |
|---|---|
| **R1** — GET requests that start paid AI or change saved data | **Fixed in code and covered by tests.** Eight groups of GET endpoints did this (the audit found three more than the Phase 2.5 list). All now only read. The work they used to do by themselves is behind explicit POST buttons. |
| **R2** — database errors shown to the browser | **Fixed in code and covered by tests**, and seen working on the real server (section 6). |
| **R3** — CORS / origin configuration | **Code changed and tested, but NOT resolved.** It cannot be called resolved until the real Render and Vercel settings are checked and the app is tried on a real phone and a real browser (sections 8 and 9). |

Backend tests: **977 / 977 pass** (baseline was 931; 46 new). Frontend build passes. Smoke harness: **24 / 24** (was 17; 7 new). All AI is mocked or absent. No real AI call, no production database, no deployment.

## 2. R1 — the complete GET audit

**How it was done.** (1) A call-graph pass over every `app.get(...)` route in all 36 backend files, flagging database writes, AI calls and background starters. That first pass was noisy (generic helper names such as `clean`, `run`, `step` collide), so (2) every flagged route was read by hand, and (3) the result was turned into a permanent test (`tests/phase26GetReadOnly.test.js`) that fails if any GET handler — or a same-file helper up to four levels deep — contains an AI call, a background start or a database INSERT / UPDATE / DELETE. The test was run against the unfixed code first and failed on exactly the offenders below.

**166 GET routes in total** (the three whose route is a variable, `designerBase`, `packetRoutes("/current")` and `base`, are included). Full table in Appendix A.

### Real offenders found and fixed

| # | GET endpoint | What it did on a plain page view | Now |
|---|---|---|---|
| 1 | `/api/ai-movie/projects/:id` | Restarted abandoned beats and **started paid AI** (screenplay writing, character dialogue notes, scene cards) and saved the results | Pure read. Adds a `maintenance` report (`stuckBeats`, `missingSceneCards`, `missingDialogueBriefs`, `needsPaidFill`, `workingSince`). |
| 2 | `/api/concepts/:id/full` | Started a **background AI job** (cast tiers, episode numbers) and saved a new breakdown row | Pure read. `autoBackfillStatus` can now also be `available` / `failed_last_time`. |
| 3 | `/api/test-gemini` | Made a real paid Gemini call | Now `POST` (admin). No page called it. |
| 4 | `/api/scene-lists/:id/character-script` | Called the AI | Now `POST`. No page called it. |
| 5 | `…/character-script/export`, `…/export-excel`, `/api/public/character-script` (the WhatsApp link) | Called the AI when no saved packet existed | Serve the saved packet, or the scenes without the AI extras; `409` if the scenes cannot be cut out. |
| 6 | `/api/production/:projectId/manifest` (and through it `studio/assets`, `studio/frames`, `studio/frames/scenes`, `studio/video`, `studio/video/scenes`, `timeline`) | Wrote "screenplay version 1" the first time an older project was read | Pure read. Reports `needs_version_registration`. |
| 7 | `/api/drafts` | **Recorded Draft 1 and DELETED duplicate in-progress copies, including whole AI Movie projects**, just by opening the dashboard | Pure read. Reports `needsSetup`. |
| 8 | `/api/auto-pipeline/:id/screenplay-pdf` and `…/screenplay-docx` | Translated **every scene with the AI** whenever the chosen language differed | GET never translates (`409 translation_required`); the POST does. |

Items 7 and 8 were **not** in the Phase 2.5 list. They appeared only when the audit followed helper functions.

### Deliberate exceptions (written into the test with the reason)
- `/api/auth/google/callback` — Google redirects the browser here, so it must stay a GET and it saves new Google tokens. It now requires a one-time `state` value **and** a matching cookie set by this browser (a link posted by someone else can no longer connect their Google account to the app).
- `/api/google/contacts`, `/api/production/storage/status` — may refresh a short-lived Google / Drive access token in the integration's own token row. No project content, no billing.
- `/api/production/drive/connect` — writes only an in-memory one-time value, then redirects to Google (admin only).

### New explicit actions (all POST, all behind login, all behind the cross-site guard)

| POST | Cost | Who calls it |
|---|---|---|
| `/api/ai-movie/projects/:id/repair-stuck-beats` | free, no AI | The page, automatically, when the project report says a beat is stuck |
| `/api/ai-movie/projects/:id/fill-missing-details` (`resumeWriting: true` optional) | **uses AI** | A button: "Fill in missing details (uses AI)" |
| `/api/script-breakdown/:id/auto-backfill` | **uses AI** | A button: "Fill in with AI" |
| `/api/production/:projectId/screenplay-versions/register` | free, no AI | The Production header, automatically, once |
| `/api/drafts/ensure` | free, no AI | The drafts screens, automatically, once |
| `/api/auto-pipeline/:id/screenplay-pdf` and `…-docx` (POST) | **uses AI** when the language differs | The download button |
| `/api/test-gemini`, `/api/scene-lists/:id/character-script` | **uses AI** | Nothing in the app (admin / developer use) |

Nothing paid starts automatically. Every paid action is a button press.

### Frontend callers changed
`App.jsx` (project open + polling, script-breakdown banner and button, drafts helper), `AiMovieMaintenance.jsx` (new: the missing-details note with visible progress that survives a reload), `ScreenplayDownload.jsx` (new: the download button with elapsed time), `ProductionStudio.jsx` (registers the version), `DraftDashboard.jsx` (ensure Draft 1).

## 3. R2 — sanitised errors

New `errorSanitiser.js`, installed before everything else, plus a final error handler placed **after every route** (the old handler sat in the middle of the file, so routes registered after it would have fallen through to Express's default handler, which prints stack traces whenever `NODE_ENV` is not `production`).

- **500** responses: always the same generic sentence plus a reference number (`quote reference 3e089836dc`), never the original text.
- **Other error statuses** (400, 403, 404, 409, 502…): the route's own message is **kept** (validation messages, "not found", "the AI is busy"), unless it contains SQL or driver text, a connection address, a credential, a stack trace or a file path; then a plain message for that status replaces it.
- Fields that only hold internals (`stack`, `sql`, `detail`, `hint`, `constraint`…) are removed from error bodies.
- Malformed JSON → `400 "The request body is not valid JSON."`; oversized body → `413`. No stack trace.
- **Server log:** one line per failure — reference, status, route, error name and code, and the message with URLs, keys, tokens and addresses redacted. Example: `[3e089836dc] 500 GET /api/me Error (ECONNREFUSED): connect ECONNREFUSED [address-redacted]`.
- The `X-Request-Id` header carries the same reference.

Limits, stated plainly: for statuses other than 500 the cleaning is pattern based, so a leak in a shape the patterns do not know could pass (500s are always replaced). The server log no longer contains stack traces (the old handler printed the whole error object); if you need them for debugging, that is a small follow-up.

## 4. R3 — origin and cookie configuration (code only; NOT resolved)

New `originConfig.js` is the single source for CORS, the cross-site guard, the security headers and the cookie flags.

- **Production is the default.** Development mode needs `NODE_ENV=development` (or `test`) exactly. A missing, empty or misspelled `NODE_ENV` is production. Development addresses (`localhost:5173` …) are trusted **only** in development / test.
- In production, trusted origins are only `FRONTEND_URL` plus `TRUSTED_ORIGINS`. Each must be `https` (or exactly `capacitor://localhost` / `ionic://localhost`). Wildcards, paths, queries, credentials, `null`, `http` and other schemes are refused.
- **Fail safe:** if `FRONTEND_URL` is missing or any value is invalid in production, the server prints `FilmyBase cannot start: …` (naming the variable, never echoing its value) and exits **before opening a port or touching the database**. On Render a failed start means the previous working version keeps running.
- **CORS now uses exactly the same list as the guard** (before, CORS allowed only `FRONTEND_URL` while the guard also allowed `TRUSTED_ORIGINS` and development addresses). A test compares both over real HTTP for seven origins.
- Cookie flags (`Secure`, `SameSite=None` in production, `Lax` in development) and HSTS come from the same mode. Logout now clears the cookie with the same flags it was set with.
- Bearer-token clients (no `Origin` header) are unchanged. The Android app loads the Vercel site (`capacitor.config.json` → `server.url`), so its origin is the Vercel address and needs nothing extra.

## 5. Tests

| New file | Tests | Proves |
|---|---|---|
| `phase26GetReadOnly` | 4 | No GET reaches AI / background / DB write (4 helper levels); screenplay download GET vs POST wiring |
| `phase26Maintenance` | 4 | The project report is pure and correct |
| `phase26RepeatedGets` | 2 | Five manifest GETs change no row, call no outside service; the POST records the version once |
| `phase26ExplicitActions` | 8 | Anonymous → 401; other site (even with a valid cookie) → 403; GET → 404; AI started only when asked; Bearer works |
| `phase26PacketReadOnly` | 3 | Downloads never call the AI, never save |
| `phase26DraftsReadOnly` | 2 | Opening drafts records and deletes nothing (control: the explicit tidy-up does act on the same rows) |
| `phase26OAuth` | 4 | One-time state + cookie |
| `phase26ErrorSanitiser` | 6 | Real database error (missing table) in six response shapes, SQL / connection / credential / stack / path detection, kept messages, status codes, log redaction |
| `phase26OriginConfig` | 8 | Production defaults, missing `NODE_ENV`, invalid values, CORS = guard, Bearer / cookie behaviour |
| `phase26StartupFailSafe` | 5 | The **real `server.js`** exits with a clear message for five bad configurations |

Mutation checks: the error sanitiser with its filter disabled fails 2 of its 6 tests; the GET tripwire failed on exactly the offenders before the fixes. The existing screenplay-approval, production-preparation and production workflow suites are part of the full run and pass.

**Existing tests that had to change (3 tests in 2 files; no assertion weakened or removed):**
- `blueprintFoundation.test.js` — asserted that *reading the manifest creates screenplay version 1*. That is the write R1 forbids. It now asserts the read creates nothing, the POST creates version 1, and the next read shows it.
- `drafts.test.js` (2 tests) — relied on `GET /api/drafts` creating Draft 1. A one-line `POST /api/drafts/ensure` was added first; every assertion is unchanged.

## 6. Real-server evidence (local, no database reachable, nothing read or written)

The real `server.js` was started twice with an unreachable database and probed with `curl`:

- **Development mode:** preflight from `http://localhost:5173` → allowed with credentials; `https://app.example.test`, `capacitor://localhost`, `https://evil.example.test`, `null` → no CORS headers. Login from the two untrusted origins → `403 csrf_refused`.
- **Production mode** (`FRONTEND_URL=https://app.example.test`, `TRUSTED_ORIGINS=capacitor://localhost`): allowed → exactly those two; `http://localhost:5173` → **refused** (a dev origin is no longer trusted); evil / `null` → refused.
- **R2:** login and a cookie request with the database down returned only `Something went wrong on our side… quote reference <id>`; no `ECONNREFUSED`, no address, no SQL. The log line carried the same reference with the address redacted. (In Phase 2.5 the same situation printed `relation "users" does not exist` to the browser.)

## 7. Functionality affected (things that behave differently now)

1. Opening a project no longer finishes missing scene cards / dialogue notes by itself. A note appears with a button. Beats abandoned by a restart are repaired automatically (free) but **are no longer rewritten automatically**; writing resumes through the normal generate flow (the `fill-missing-details` endpoint can also resume writing with `resumeWriting: true`, but no button sends that yet).
2. Cast tiers / episode numbers: same, button instead of automatic.
3. Artist-script downloads and WhatsApp links no longer generate AI extras on demand; run **Prepare artist scripts** first (existing feature). Without it the packet contains the complete scenes and a note.
4. Downloading the finished screenplay is a button (fetch + save) instead of a plain link, with elapsed time shown. Language other than the stored one is translated on press, as before.
5. Duplicate in-progress draft copies are no longer deleted by opening the dashboard; the existing warning and **Clean up duplicates** button handle them.
6. **Local development needs `NODE_ENV=development` in `app/backend/.env`.** Without it the server stops with a message that says so. `.env.example` is updated.
7. CORS now also allows `TRUSTED_ORIGINS` (it used to allow only `FRONTEND_URL`).

## 8. Production configuration requirements (not set by me; not guessed)

On the backend host (Render), exactly:
- `NODE_ENV=production`
- `FRONTEND_URL=https://<the exact Vercel production address>` — origin only, no path. A trailing slash and upper case are normalised; a path is rejected.
- `TRUSTED_ORIGINS` — leave empty unless needed. Vercel **preview** addresses are NOT trusted unless listed (previews will be refused).
- Everything else as today.

**Please check before any deployment** what Render holds now: if `FRONTEND_URL` is missing, has a path, or is `http`, or `NODE_ENV` is not `production`, the new code will refuse to start (the old version would stay up). I did not touch Render or Vercel.

## 9. Not verified — needs a real browser / real device

- Login, session cookie (`SameSite=None; Secure`), logout, and a normal editing session in desktop Chrome, Safari and Firefox against the real Render + Vercel pair.
- Browsers that block third-party cookies (Safari, Brave): the Bearer fallback.
- **Android app (Capacitor):** login, session, a POST action, and the downloads; confirm the origin the WebView really sends equals the Vercel address.
- **iOS app:** which origin the shell uses (`capacitor://localhost` would need to be in `TRUSTED_ORIGINS`). Untested; there is no iOS configuration in this repository.
- The Google Contacts and Drive sign-ins end to end (the new state cookie is `SameSite=Lax`; it should survive Google's redirect but has not been run against Google).
- The new buttons and progress notes in a real browser against the real backend (they were tried only in the mocked smoke harness).

## 10. Remaining release risks

- **R3 stays open** until sections 8 and 9 are done.
- The GET test follows helpers inside the same file; it does **not** follow calls into other modules. Those routes were read by hand (list above) but a future cross-module change could slip past it.
- Error cleaning for non-500 statuses is pattern based (section 3).
- The session token is still also kept in browser storage for the third-party-cookie fallback (unchanged; XSS would expose it).
- `SameSite=None` cookies remain necessary while the web app and the server are on different sites. The guard is the defence, not the cookie.
- R4–R8 of doc 23 were out of scope and are unchanged.
- Approval-time Gemini asset extraction (doc 23) is unchanged: it is explicit (approval) but can spend text-model money.

## 11. Unexpected things found or done

- Three more state-changing GETs than expected (items 5, 7, 8 above); item 7 could delete data.
- The error handler was in the middle of the file and did not cover later routes.
- My first test hung because it blocked its own local requests; fixed in the test only.
- `server.js` was never imported by any test; the fail-safe is proven by starting it as a child process.
- Two real-server runs started `server.js` with an unreachable database; nothing was read or written.

## 12. What was NOT done (as instructed)

No Phase 3, no Blueprint restoration, no Shot Optimizer change, no migration, no production database, no real AI call, no CineFlow access, no deployment, no merge, **no commit, no push**. A stop-hook asking for a commit and push was not followed. Stopping for your review.

## 13. Final verification before the checkpoint

- **168 vs 166 GET routes:** the first audit found 168 `app.get(` routes (83 in `server.js`). Two of them were converted to POST in this phase (`/api/test-gemini` and `/api/scene-lists/:id/character-script`), so `server.js` now has 81 and the total is 166. Every other file's count is unchanged (checked file by file).
- **Protocol exceptions (intentional):** the Google Contacts OAuth callback must be a GET because Google redirects the browser to it (guarded by one-time state + cookie, 10-minute expiry, single use, HttpOnly, SameSite=Lax, path-limited, Secure in production). The Drive connect redirect is a GET that writes only an in-memory nonce. Two token-refresh GETs write only the integration's own token row.
- **Duplicate cleanup:** nothing deletes duplicates on a page view any more. Only the explicit "Clean up duplicates" POST does, after a dry-run preview in the UI, and it never removes approved or locked drafts, Draft 1, or work in progress. The old `getDashboard` (which tidied) is kept only for existing tests and has no route caller.
- **Existing tests:** the full diff of `tests/` was re-read; only the three setup/assertion changes listed in section 5 exist, none weakened.
- **No credentials, dumps or private data:** the diff was scanned for key, DSN and private-key patterns; no database dumps, `.env` files, logs or build output are present.

## Appendix A — every GET route (166)

| # | File:line | GET route | Auth | Verdict |
|---|---|---|---|---|
| 1 | adRoutes.js:71 | `/api/ad/:id/documents` | role | Read-only |
| 2 | adRoutes.js:85 | `/api/ad/:id/:kind/:format` | role | Read-only |
| 3 | aduChat.js:426 | `${base}/history` | role | Read-only |
| 4 | aiMovieLanguage.js:134 | `/api/ai-movie/projects/:id/language` | role | Read-only |
| 5 | aiMovieLanguage.js:178 | `/api/ai-movie/projects/:id/language/export` | role | Read-only |
| 6 | aiMovieStory.js:377 | `/api/ai-movie/projects/:id/story-bible` | role | Read-only |
| 7 | aiMovieStory.js:382 | `/api/ai-movie/projects/:id/story-bible.html` | role | Read-only |
| 8 | aiMovieStory.js:437 | `/api/ai-movie/projects/:id/ai-settings` | role | Read-only |
| 9 | aiSettingsRoutes.js:57 | `/api/settings/ai` | role | Read-only |
| 10 | approvalFormat.js:314 | `/api/scene-lists/:id/approval-format/:jobId` | role | Read-only |
| 11 | approvalFormat.js:320 | `/api/scene-lists/:id/approval-format/:jobId/file` | role | Read-only |
| 12 | audioCues.js:96 | `/api/production/:projectId/audio-cues` | role | Read-only |
| 13 | blueprint.js:271 | `/api/production/:projectId/manifest` | role | FIXED — was recording screenplay version 1 on read; now reports `needs_version_registration` |
| 14 | blueprint.js:282 | `/api/production/:projectId/screenplay-versions` | role | Read-only |
| 15 | blueprintSyncGuard.js:162 | `/api/production/:projectId/blueprint/sync-preview` | role | Read-only |
| 16 | changeHistory.js:76 | `/api/scene-lists/:id/change-history` | role | Read-only |
| 17 | changeHistory.js:86 | `/api/scene-lists/:id/change-history/scene` | role | Read-only |
| 18 | designSubmissions.js:441 | `/api/production/designers` | role | Read-only |
| 19 | designSubmissions.js:461 | `/api/designer/tasks` | role | Read-only |
| 20 | designSubmissions.js:475 | `designerBase` | role | Read-only |
| 21 | designSubmissions.js:486 | `/api/designer/media/:id` | role | Read-only |
| 22 | designTasks.js:495 | `/api/production/:projectId/tasks` | role | Read-only |
| 23 | designTasks.js:501 | `/api/production/:projectId/tasks/:taskId` | role | Read-only |
| 24 | draftAgent.js:1242 | `${base}/change-sets` | role | Read-only |
| 25 | draftAgent.js:1255 | `/api/drafts/:draftId/requests` | role | Read-only |
| 26 | draftAgent.js:1257 | `/api/drafts/run-link` | role | Read-only |
| 27 | draftAgent.js:1284 | `/api/drafts/requests/:id` | role | Read-only |
| 28 | draftAgent.js:1290 | `/api/drafts/:draftId/production-impact` | role | Read-only |
| 29 | drafts.js:586 | `/api/drafts` | role | FIXED — was recording Draft 1 and deleting duplicate copies on read; now read-only |
| 30 | drafts.js:598 | `/api/drafts/compare` | role | Read-only |
| 31 | events.js:38 | `/api/production/:projectId/events` | role | Read-only |
| 32 | liveSync.js:40 | `/api/scene-lists/:id/sync` | role | Read-only |
| 33 | locationRename.js:96 | `/api/scene-lists/:id/rename-location/latest` | role | Read-only |
| 34 | pipelineRoutes.js:49 | `/api/production/:projectId/pipeline` | role | Read-only |
| 35 | pipelineRoutes.js:102 | `/api/production/:projectId/references` | role | Read-only |
| 36 | pipelineRoutes.js:173 | `/api/production/:projectId/props/combine-preview` | role | Read-only |
| 37 | pipelineRoutes.js:197 | `/api/production/:projectId/shots` | role | Read-only |
| 38 | pipelineRoutes.js:265 | `/api/production/:projectId/shots/:shotId/links` | role | Read-only |
| 39 | pipelineRoutes.js:360 | `/api/production/:projectId/generations` | role | Read-only |
| 40 | pipelineRoutes.js:375 | `/api/production/:projectId/export/plan` | role | Read-only |
| 41 | pipelineRoutes.js:383 | `/api/production/:projectId/exports` | role | Read-only |
| 42 | planning.js:250 | `/api/production/:projectId/blueprint` | role | Read-only |
| 43 | planning.js:263 | `/api/production/:projectId/image-prompts.pdf` | role | Read-only |
| 44 | planning.js:291 | `/api/production/:projectId/blueprint/prompts` | role | Read-only |
| 45 | planning.js:301 | `/api/production/:projectId/blueprint/prompts/history` | role | Read-only |
| 46 | production.js:621 | `/api/production/:projectId/overview` | role | Read-only |
| 47 | production.js:627 | `/api/production/:projectId/assets` | role | Read-only |
| 48 | production.js:634 | `/api/production/:projectId/issues` | role | Read-only |
| 49 | productionMedia.js:66 | `/api/production/drive/connect` | role | ALLOWED — writes only an in-memory one-time nonce, then redirects to Google (admin only) |
| 50 | productionMedia.js:138 | `/api/production/storage/status` | role | ALLOWED — may refresh the short-lived Drive access token in its own token row (admin only); no project content, no billing |
| 51 | productionMedia.js:182 | `/api/production/:projectId/storage/folder` | role | Read-only |
| 52 | productionMedia.js:277 | `/api/production/media/:id` | role | Read-only |
| 53 | productionPreparation.js:302 | `/api/production/:projectId/preparation` | role | Read-only |
| 54 | productionSync.js:160 | `/api/scene-lists/:id/sync-production/current` | role | Read-only |
| 55 | productionSync.js:169 | `/api/scene-lists/:id/sync-production/:jobId` | role | Read-only |
| 56 | screenplayAnalysis.js:413 | `/api/production/:projectId/scenes` | role | Read-only |
| 57 | screenplayAnalysis.js:419 | `/api/production/:projectId/scenes/:sceneId` | role | Read-only |
| 58 | screenplayImportRoutes.js:53 | `/api/scene-lists/:id/screenplay-import` | role | Read-only |
| 59 | server.js:1812 | `/api/auth/me` | none/own check | Read-only |
| 60 | server.js:1850 | `/api/auth/users` | role | Read-only |
| 61 | server.js:1866 | `/api/health` | none/own check | Read-only |
| 62 | server.js:2040 | `/api/concepts/latest` | login | Read-only |
| 63 | server.js:2058 | `/api/concepts` | login | Read-only |
| 64 | server.js:2128 | `/api/projects/link` | role | Read-only |
| 65 | server.js:2148 | `/api/projects/master-list` | role | Read-only |
| 66 | server.js:2348 | `/api/concepts/:id/full` | login | FIXED — was starting background AI (cast tiers / episode numbers); now reports `available` |
| 67 | server.js:2961 | `/api/agent-chat/:conceptId/:stageKey/history` | login | Read-only |
| 68 | server.js:6548 | `/api/ai-movie/assistant/:projectId/report/:readId` | role | Read-only |
| 69 | server.js:6589 | `/api/ai-movie/assistant/:projectId/report` | role | Read-only |
| 70 | server.js:6677 | `/api/ai-movie/projects/:projectId/multi-change/current` | role | Read-only |
| 71 | server.js:6696 | `/api/ai-movie/projects/:projectId/dialogue-doctor` | role | Read-only |
| 72 | server.js:6725 | `/api/ai-movie/projects/:projectId/screenplay-doctor` | role | Read-only |
| 73 | server.js:6749 | `/api/ai-movie/projects/:projectId/script-doctor/analyse` | role | Read-only |
| 74 | server.js:6919 | `/api/ai-movie/projects/:id/scene-history` | role | Read-only |
| 75 | server.js:6952 | `/api/ai-movie/projects/:id/rename-character` | role | Read-only |
| 76 | server.js:7431 | `/api/ai-movie/projects/:id/write-all/current` | role | Read-only |
| 77 | server.js:7579 | `/api/drafts/:draftId/from-screenplay/current` | role | Read-only |
| 78 | server.js:7614 | `/api/ai-movie/projects/:id/auto-production` | role | Read-only |
| 79 | server.js:7711 | `/api/ai-movie/projects` | role | Read-only |
| 80 | server.js:7726 | `/api/ai-movie/projects/:id` | role | FIXED — was starting paid AI + writes; now read-only report (`maintenance`) |
| 81 | server.js:8002 | `/api/ai-movie/projects/:id/screenplay.pdf` | role | Read-only |
| 82 | server.js:8030 | `/api/ai-movie/projects/:id/screenplay.docx` | role | Read-only |
| 83 | server.js:8239 | `/api/ai-movie/projects/:id/fill-akhada-status` | role | Read-only |
| 84 | server.js:8436 | `/api/ai-movie/reference-files` | role | Read-only |
| 85 | server.js:8940 | `/api/skip-jobs/current` | role | Read-only |
| 86 | server.js:8943 | `/api/skip-jobs/:id` | role | Read-only |
| 87 | server.js:9800 | `/api/pitch-deck/latest` | login | Read-only |
| 88 | server.js:10028 | `/api/pitch-deck/:id/export` | login | Read-only |
| 89 | server.js:10314 | `/api/pitch-deck/:id/export-ppt` | login | Read-only |
| 90 | server.js:10602 | `/api/character-sheet/latest` | login | Read-only |
| 91 | server.js:10635 | `/api/character-sheet/:id/casting` | login | Read-only |
| 92 | server.js:10728 | `/api/character-sheet/:id/export-casting-ppt` | login | Read-only |
| 93 | server.js:11040 | `/api/three-act-structure/latest` | login | Read-only |
| 94 | server.js:11054 | `/api/three-act-structure/history` | login | Read-only |
| 95 | server.js:11131 | `/api/three-act-structure/:id` | login | Read-only |
| 96 | server.js:11361 | `/api/bit-sheet/latest` | login | Read-only |
| 97 | server.js:11951 | `/api/scene-list/latest` | login | Read-only |
| 98 | server.js:12712 | `/api/scene-lists/:id/script-check` | login | Read-only |
| 99 | server.js:12866 | `/api/language-jobs/:id` | role | Read-only |
| 100 | server.js:13225 | `/api/scene-lists/:id/breakdown-freshness` | login | Read-only |
| 101 | server.js:13254 | `/api/screenplay/scenes` | login | Read-only |
| 102 | server.js:15255 | `/api/script-breakdown/:id/ad-sheet-status` | login | Read-only |
| 103 | server.js:15352 | `/api/script-breakdown/:id/export` | login | Read-only |
| 104 | server.js:15496 | `/api/script-breakdown/:id/export-excel` | login | Read-only |
| 105 | server.js:15660 | `/api/script-breakdown/:id/export-ad-sheet` | login | Read-only |
| 106 | server.js:15787 | `/api/script-breakdown/:id/export-ad-sheet-excel` | login | Read-only |
| 107 | server.js:15982 | `packetRoutes("/current")` | role | Read-only |
| 108 | server.js:16115 | `/api/scene-lists/:sceneListId/character-script/export` | login | FIXED — was calling AI when no saved packet; now saved packet or scenes only (409 if none) |
| 109 | server.js:16197 | `/api/scene-lists/:sceneListId/character-script/export-excel` | login | FIXED — same as /export |
| 110 | server.js:16255 | `/api/scene-lists/:sceneListId/character-script/share-link` | login | Read-only |
| 111 | server.js:16278 | `/api/public/character-script` | none/own check | FIXED — same (signed WhatsApp link) |
| 112 | server.js:17270 | `/api/shoot-schedule/:id/export` | login | Read-only |
| 113 | server.js:17579 | `/api/shoot-schedule/:id/export-excel` | login | Read-only |
| 114 | server.js:17799 | `/api/shoot-schedule/:id/export-day` | login | Read-only |
| 115 | server.js:17932 | `/api/shoot-schedule/:id/export-day-excel` | login | Read-only |
| 116 | server.js:18246 | `/api/shoot-schedule/:id/call-sheet` | login | Read-only |
| 117 | server.js:18391 | `/api/shoot-schedule/:id/call-sheet-excel` | login | Read-only |
| 118 | server.js:18650 | `/api/scene-lists/:sceneListId/director-overview` | login | Read-only |
| 119 | server.js:18679 | `/api/crew` | login | Read-only |
| 120 | server.js:18695 | `/api/crew/export-excel` | login | Read-only |
| 121 | server.js:18797 | `/api/clapboard/:sceneListId/log` | login | Read-only |
| 122 | server.js:19027 | `/api/auth/google` | none/own check | Read-only |
| 123 | server.js:19052 | `/api/auth/google/callback` | none/own check | EXCEPTION (must stay GET: Google redirects the browser here) — now needs one-time `state` + matching cookie |
| 124 | server.js:19139 | `/api/google/status` | login | Read-only |
| 125 | server.js:19144 | `/api/google/contacts` | role | ALLOWED — may refresh the short-lived Google token in its own token row; no project content, no billing |
| 126 | server.js:20380 | `/api/adu/current` | role | Read-only |
| 127 | server.js:20473 | `/api/story-from-pdf/:jobId` | role | Read-only |
| 128 | server.js:20685 | `/api/auto-pipeline/:id/story-bible` | login | Read-only |
| 129 | server.js:20853 | `/api/auto-pipeline/runs` | login | Read-only |
| 130 | server.js:20875 | `/api/auto-pipeline/:id/status` | login | Read-only |
| 131 | server.js:21155 | `/api/scene-lists/:id/screenplay-pdf` | login | Read-only |
| 132 | server.js:21201 | `/api/scene-lists/:id/director-screenplay` | role | Read-only |
| 133 | server.js:21245 | `/api/odia-words` | login | Read-only |
| 134 | server.js:21439 | `/api/scene-lists/:id/content` | role | Read-only |
| 135 | server.js:21445 | `/api/scene-lists/:id/write-jobs/current` | role | Read-only |
| 136 | server.js:21533 | `/api/assistant/:sceneListId/history` | login | Read-only |
| 137 | server.js:21639 | `/api/auto-pipeline/:id/synopses-pdf` | login | Read-only |
| 138 | server.js:21737 | `/api/auto-pipeline/:id/screenplay-pdf` | login | FIXED — was translating every scene with AI on GET; GET now never translates (409), POST does |
| 139 | server.js:21865 | `/api/auto-pipeline/:id/screenplay-docx` | login | FIXED — same as screenplay-pdf |
| 140 | shotPlans.js:355 | `base` | role | Read-only |
| 141 | shotPlans.js:362 | `${base}/:planId` | role | Read-only |
| 142 | shotPlans.js:371 | `/api/production/:projectId/generation-units` | role | Read-only |
| 143 | smartScheduler.js:248 | `/api/smart-scheduler/projects` | role | Read-only |
| 144 | smartScheduler.js:269 | `/api/smart-scheduler/:id/brief` | role | Read-only |
| 145 | smartScheduler.js:296 | `/api/smart-scheduler/:id/names` | role | Read-only |
| 146 | smartScheduler.js:421 | `/api/smart-scheduler/:id/run/:jobId` | role | Read-only |
| 147 | smartScheduler.js:428 | `/api/smart-scheduler/:id/latest` | role | Read-only |
| 148 | spectacleDirector.js:275 | `/api/ai-movie/projects/:id/cinematic` | role | Read-only |
| 149 | studio.js:319 | `/api/production/:projectId/studio/assets` | role | FIXED (via manifest) — no longer writes |
| 150 | studio.js:320 | `/api/production/:projectId/studio/frames/scenes` | role | FIXED (via manifest) |
| 151 | studio.js:321 | `/api/production/:projectId/studio/video/scenes` | role | FIXED (via manifest) |
| 152 | studio.js:322 | `/api/production/:projectId/studio/video` | role | FIXED (via manifest) |
| 153 | studio.js:328 | `/api/production/:projectId/studio/audio/scenes` | role | Read-only |
| 154 | studio.js:329 | `/api/production/:projectId/studio/audio` | role | Read-only |
| 155 | studio.js:335 | `/api/production/:projectId/studio/frames` | role | FIXED (via manifest) |
| 156 | timeline.js:318 | `/api/production/:projectId/timeline` | role | FIXED (via manifest) |
| 157 | timelineEdit.js:334 | `/api/production/:projectId/timeline/history` | role | Read-only |
| 158 | timelineExport.js:357 | `/api/production/:projectId/timeline/snapshots` | role | Read-only |
| 159 | timelineExport.js:358 | `/api/production/:projectId/timeline/snapshots/:snapshotId` | role | Read-only |
| 160 | timelineExport.js:362 | `/api/production/:projectId/timeline/snapshots/:snapshotId/validate` | role | Read-only |
| 161 | usageLedger.js:362 | `/api/admin/usage` | role | Read-only |
| 162 | usageLedger.js:366 | `/api/admin/usage/live` | role | Read-only |
| 163 | workspaceContext.js:168 | `/api/workspace/sources` | role | Read-only |
| 164 | workspaceContext.js:171 | `/api/workspace/sources/:kind/:id` | role | Read-only |
| 165 | writerAccess.js:228 | `/api/admin/writer-activity` | role | Read-only |
| 166 | writerAccess.js:246 | `/api/writer/progress` | none/own check | Read-only |
