# Production-preparation panel — browser smoke check

A small, repeatable check that the **Production preparation** panel (`PreparationPanel` in `src/ProductionStudio.jsx`) behaves as designed in a real browser.
It is **not** wired into `package.json` and adds **no dependency**.

## Run it
From `app/frontend`:
```
node smoke/run.cjs
```
It builds `smoke/main.jsx` with the frontend's own Vite (output `smoke/dist`, git-ignored), serves it on a random local port, opens it in headless Chromium and prints `PASS`/`FAIL` lines (exit code 0 = all passed). Screenshots go to a temporary folder (or `SMOKE_OUT=/some/dir`), never into the repository.
**Needs Playwright with a Chromium browser available to Node** (`require('playwright')` must resolve). It is not a dependency of this project; in the cloud sandbox it is preinstalled. On another machine install it yourself outside this repo (for example `npm i -g playwright && npx playwright install chromium`), or ask before adding it to the project.

## What it verifies (11 checks)
Against a **mocked server** (`smoke/main.jsx` replaces `fetch`) that walks one old project through: assumed approval → Confirm → failed Prepare → Try again → prepared.
1. An old project's approval is worded as "assumed approved (older project, never recorded)".
2. Confirm is offered, and Prepare is **not**, until it is confirmed.
3. A stale Auto Production message is shown as an "earlier run" note, not as an old "67 shots" claim.
4. Confirming shows visible progress with elapsed seconds.
5. After confirming, the approver's name is shown.
6. Preparing shows visible progress.
7. A failure shows a red, already-sanitised message and a **Try again** button.
8. A successful retry shows the confirmation and no action buttons.
9. Opening the panel makes **only one read request** (`GET …/preparation`).
10. The only writes are the three button presses, in order.
11. No uncaught page errors.

## What it does NOT verify
- The real backend, the database, login/roles, or any real project data.
- The rest of the app (stage dots, approve notices in `App.jsx` / `AiMovieWriteAll.jsx`, the Production Studio layout, styling — the harness page loads no app CSS).
- Other browsers, phones, the Android shell, accessibility, or performance.
- Anything about paid AI generation.
The backend behaviour behind these buttons is covered by the Node tests (`tests/productionPreparation.test.js` and others).
