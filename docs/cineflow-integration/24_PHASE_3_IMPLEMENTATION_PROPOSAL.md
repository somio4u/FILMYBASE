# 24 — Phase 3 Implementation Proposal: Blueprint and Shot Optimizer restoration

**Status:** PROPOSAL ONLY. Nothing here is implemented; no application code was changed to write it. Everything below was found by **reading the code** (CODE) unless marked otherwise; nothing was run against production, a real browser or a real AI provider.
**Baseline:** the Phase 2.5 checkpoint (`213216b`) on `feature/cineflow-integration`. **Release status:** production deployment is **not authorised**; the unresolved release risks R1–R8 in `23` §10 still stand and Phase 3 does not close them.
**Needs from the director before any work starts:** the decisions in §10.

## 1. Summary
The Blueprint screen and the Shot Optimizer are **not broken or missing. They were hidden on purpose**, when Auto Production learned to plan prompts and approve the Blueprint by itself ("Adu plans and approves the Blueprint himself, so it has no screen"). The Optimizer is mounted — but **inside** the Blueprint screen, so hiding one hides the other. Restoring them is mostly a front-end change; the **real work is making them safe**, because two operations behind them can destroy director work: approving an optimizer plan deletes merged-away shots (and, through the database's cascade rules, their prompts — including prompts the director edited), and restoring a plan re-creates shots with **new** database ids. I propose restoring access **read-first**, with the same style of guards Phase 2.5 added to the re-read route, a director-controlled Blueprint review step as an opt-in, and no change to what Express users get by default.

## 2. Why the Blueprint is hidden or redirected (CODE)
| Where | What it does |
|---|---|
| `App.jsx:9228-9230` | `productionView = rawProductionView === 'blueprint' ? 'storyboardDesigner' : rawProductionView` — any link or saved state that opens `blueprint` is **redirected** to the Storyboard Designer. The comment gives the reason: "The Production Blueprint is planned and approved by Adu himself now, so it has no screen." |
| `App.jsx:14560` | the left menu is built from `PRODUCTION_WORKSPACES` with `.filter(([key]) => key !== 'blueprint')` — the entry is **removed from the menu**. |
| `ProductionStudio.jsx` (`PRODUCTION_WORKSPACES.blueprint`, and the switch at the bottom) | the workspace and `<Blueprint …/>` still exist and render when `workspace === 'blueprint'`; only the two hides above stop anyone reaching it. |
| `PROGRESS.md` (Storyboard Designer entries) | the recorded history: the Blueprint screen was removed from navigation when the Storyboard Designer page was introduced and Adu was given the "finish" phase; *"Old links to the Shots / Storyboard / Blueprint screens now open it."* |
| `autoProduction.js:134-153` (`runFinish`) | after the **last scene's shots are approved**, Auto Production (1) plans the prompts, (2) validates, (3) **approves the Blueprint itself**, which creates the Timeline placeholders. The approval is recorded under the signed-in user (`approved_by`), with no marker that an automatic worker did it. |
**Consequences of the hiding:** the director has no screen to review the Blueprint (checklist, cost estimate, prompt library, validation warnings); the prompt library and per-prompt editing/history (`/blueprint/prompts`, `/prompts/history`, `PUT /prompts`) are reachable by API only; "Reopen Blueprint" (the only way to use the Optimizer again after Auto Production approved it) is unreachable; and **guidance now points at screens that cannot be opened** — for example the validation warning `dense_shot_plan` (`planning.js:164`) tells the director to use the Shot Optimization review, which is not reachable.

## 3. Why the Shot Optimizer is not mounted (CODE)
`ShotOptimization.jsx` is imported and rendered **only** by `Blueprint.jsx:234` (inside the Blueprint's Shots tab). It is therefore unmounted whenever the Blueprint is. Its backend routes (`shotPlans.js:355-376`: create, adjust, review, approve, restore, generation units, signature) are live and tested (`tests/shotPlans.test.js` 9 tests, `shotOptimizer.test.js` 10 tests). The engine already protects signature shots, scene boundaries, changes of place and dense dialogue (`shotOptimizer.js`).
**Second gate:** both `approvePlan` (`shotPlans.js:184`) and `restorePlan` (`:249`) refuse while the Blueprint is **approved** ("Reopen it first"). Auto Production approves the Blueprint as soon as the last scene's shots are approved, so in the default Express flow the Optimizer's window is **only between "shots exist" and "last scene approved"** — a window in which no screen exists for it today.

## 4. Existing Blueprint approval and reopening behaviour (CODE)
| Operation | Behaviour | Free or paid |
|---|---|---|
| `validateBlueprint` (`planning.js`) | Errors block approval: no scenes/shots, shots not approved, duplicate ids, bad durations, missing or **stale prompts**, screenplay changed since the draft started. Warnings: unused assets, dialogue not covered by a shot, no environment, runtime shortfall, **dense shot plan**, over budget. | free |
| `approveBlueprint` (`:180`) | requires validation OK; marks the Blueprint `approved`, stores the validation, the estimate, a **shot fingerprint**, `approved_at`, `approved_by`; creates **Timeline placeholders** (no media). Idempotent. | free |
| `reopenBlueprint` (`:198`) | the approved Blueprint becomes `superseded` (history), a **new draft** opens (version + 1). "Prompts, media and the timeline are kept." Needs an approved Blueprint. | free |
| `blueprintStaleness` (`:209`) | an approved Blueprint is shown **stale** if the screenplay version moved, the shots changed (fingerprint) or prompts are out of date; **nothing is deleted**. | free |
| `planPrompts` | writes missing/outdated prompts; a person's **edited** prompt is never overwritten (`kept_edited`; it then shows as stale). | free (deterministic) |
| Optimizer `createPlan` / `adjustPlan` | a numbered **draft** proposal; the original shots are saved inside the plan; nothing changes until approval. | free |
| Optimizer `reviewPlan` (`shotPlans.js:157`) | asks the text model to review the plan (`reviewPlanWithModel`, batched, budget-checked). | **paid text AI** (optional) |
| Optimizer `approvePlan` (`:179`) | applies the accepted merges: updates the lead shot, **moves** dialogue and asset links to it, **deletes** the other shots, renumbers, replaces generation units, marks the touched scenes' shots **approved**, writes an audit row, then plans prompts. | free |
| Optimizer `restorePlan` (`:244`) | only while the Blueprint is open and **no generation exists** for any shot: **re-creates** the removed shots (same codes, **new database ids**) and re-links dialogue and assets. | free |
**Provenance gap:** Blueprint approval and shot approval record a user id but, unlike screenplay approval after Phase 2.5, **no marker of who or what** approved: when Auto Production approves the Blueprint it is indistinguishable from the director's click.

## 5. Preservation: what the existing operations can destroy (CODE; foreign keys read from the local schema, created by the same code)
Foreign-key rules on `production_shots`: `production_generations`, `production_prompts`, `production_shot_assets`, `production_shot_dialogue`, `production_generation_units` → **ON DELETE CASCADE**; `production_timeline_clips`, `production_audio_cues` → **SET NULL**.
| Risk | Why | Severity |
|---|---|---|
| **Edited prompts of merged shots are deleted** | `approvePlan` deletes every non-lead shot of an accepted group; its prompts cascade. The only guard is `m.locked || m.isSignature`, and `locked` means *a generation exists* (`shotPlans.js:72`). A shot whose prompt the director edited, or whose shot division was approved, but that has no generation yet, **is not protected**. `planPrompts` keeps edited prompts but only while the shot exists. | **High** |
| **Restore re-creates shots with new ids** | `restorePlan` inserts new rows (`INSERT … RETURNING id`) with the old codes; prompts/links of the merged shots were already cascaded away at approval, so a merge-then-restore cycle loses edited prompts and changes shot identity. The plan's `baseline` and `merged_from` still hold the **old ids**, which no longer exist. | High |
| **Timeline clips are orphaned** | clips reference shots with SET NULL; merging after the Timeline placeholders exist (reopened Blueprint) orphans them until re-approval syncs the Timeline. | Medium |
| **Shot approval by plan approval** | approving a plan marks the touched scenes' shots **approved** (the person approved the plan, so it counts), with no approver recorded on the shot. | Low–Medium (provenance) |
| **Approved-media safety** | media rows live on generations; `approvePlan` and `restorePlan` refuse when a generation exists, so **approved media is protected today** — but only because of that one check. | OK (keep and test) |
| Reopen | keeps everything (prompts, media, timeline). | OK |
| Re-read of the screenplay | guarded since Phase 2.5. | OK |

## 6. Separation of director-controlled planning from paid generation
Already true (CODE): approving a Blueprint or an optimizer plan **starts no generation**; the only entry to paid pictures/voices/video is `POST /api/production/:id/generate` (`generations.js` `start()`); the money limit applies there. To keep it that way and make it **visible**:
1. Label every Blueprint/Optimizer control as **Free (planning)** or **Uses AI (costs money)**. Today only `review` is paid text AI; the cost estimate card already shows the media estimate.
2. Put the optimizer's `review` under the **per-operation AI control** approved in D-2 (default allowed, visible, recorded). Show its cost class beside the button.
3. Never let a planning action call `generate`; add a static test that the Blueprint/Optimizer modules import no provider and a runtime test with the network blocked.
4. Record **provenance** on Blueprint approval and plan approval (see §8 WP5) so an automatic approval is never shown as the director's.
5. Keep **creative approval under the director's control** in Express by an **opt-in** review step (§7 option C), not by changing the default silently.

## 7. Express and Auto Production compatibility — options
Default Express behaviour today: shots approved scene by scene → last scene approved → Auto Production plans prompts, validates and **approves the Blueprint by itself** → Timeline exists. Existing users (and `tests/autoProduction.test.js`) rely on this.
| Option | What changes | Risk | Verdict |
|---|---|---|---|
| **A. Restore the screen only** (menu entry + remove the redirect); keep Auto Production as is | The director can look at, edit prompts in, reopen, optimize and re-approve the Blueprint **after** Auto Production approved it | The Optimizer is only usable after a **Reopen**; destructive paths in §5 are exposed to more users | Necessary but not sufficient |
| **B. A + safety guards** (WP2–WP4) | As A, with the §5 protections, previews and provenance | More code and tests | **Recommended baseline** |
| **C. B + opt-in "Review the Blueprint before Auto Production approves it"** | A per-project switch: `finish` plans prompts and validates, then **stops** at "waiting for you: review the Blueprint (and optionally optimise shots)", with the director approving by hand. Default stays automatic | Stored in the existing job/settings JSON (no schema change) or a new column (needs approval) | **Recommended**, default off |
| D. Make review mandatory for everyone | Changes Express behaviour for all existing projects | High | Not recommended |
The Optimizer's best place in the flow is **between "shots approved" and "Blueprint approved"**; with C the director gets that window deliberately.
`autoProduction.js` continues to treat a refused re-read as "needs attention" (Phase 2.5). `onShotsApproved` (`server.js:22079`) still only reacts when a job is waiting for shot approval.

## 8. Proposed scope (work packages; all test-first; none started)
**WP1 — Reachability (front end).** Add the Blueprint back to the menu and remove the `blueprint → storyboardDesigner` redirect (`App.jsx:9228-9230`, `:14560`); keep old links working. Update the dead guidance (`dense_shot_plan`, workspace intros). **No backend change.**
**WP2 — Blueprint screen safety.** The Overview's "Sync" button already calls the guarded route; show the **impact preview** (reuse `GET …/blueprint/sync-preview`) and the refusal in plain words; show **approval provenance** (reuse the Phase 2.5 labels); label free vs AI; show "approved by Auto Production on behalf of …" once WP5 lands.
**WP3 — Optimizer data protection (backend).** Before `approvePlan` deletes a shot, **protect** any shot that has: an edited prompt, a prompt of any purpose with version history the director created, an approved shot status the plan did not itself set, shot-level audio cues, or timeline clips — and refuse the **whole group** with a clear reason (`has_director_work`), listing which shots. Add the same read-only **impact preview** for a plan ("approving this will delete N shots, N prompts (N edited)…"). Make `restorePlan` refuse if the merge's removed shots had edited prompts that cannot come back, and keep restore only for the no-work case. **No automatic merge or restore may ever delete director-edited prompts or approved media.** (Restoring with preserved prompts is a Phase 5 feature, §9.)
**WP4 — Opt-in Blueprint review (Option C).** Per-project switch (no schema change: stored in the Auto Production job/settings JSON; if you prefer a proper column that is a schema change and needs your approval); `runFinish` stops with `waiting_for_you / next: review_blueprint`; the director approves by hand. Default unchanged.
**WP5 — Provenance for Blueprint and plan approvals.** Reuse the Phase 2.5 trusted internal-call check so an approval made by Auto Production is recorded as `via: "agent"`, `initiator: "auto_production"`, `onBehalfOf` the person; a director's click as `via: "approve"`. Store it **without a schema change** inside the existing `production_blueprints.validation` JSON (and the plan's `decisions`/audit detail); show it in the Blueprint header.
**WP6 — Tests and smoke** (§11). **WP7 — Report `25`** with results, files changed, rollback and remaining risks.
Out of scope: permanent identities, plan restore that keeps prompts, any change to generation, CineFlow, deployment, the release risks R1–R8.

## 9. Dependencies on permanent scene and shot identities (Phase 5)
| Phase 3 feature | Needs permanent identity? |
|---|---|
| Reachability, previews, provenance, labels, opt-in review, **refusing** merges/restores that touch director work | **No** — they only read ids and refuse |
| **Lossless merge / restore** (keep edited prompts, keep shot ids across a merge-then-restore cycle, keep Timeline clips attached) | **Yes** — needs shot uids, lineage (`merged_from` by uid) and prompt re-keying; blocked until Phase 5 |
| Applying a changed screenplay to scenes that already have shots | **Yes** (Phase 2.5 deferred it) |
| `baseline` / `merged_from` in saved plans | currently store database ids that disappear after a merge; harmless while Phase 3 only *refuses* unsafe cases, but plans must not be treated as durable records |
Scene identity is still positional (`b{beat}s{scene}`), which is why every Phase 3 guard errs on the side of refusing.

## 10. Decisions needed from the director
| ID | Question | My recommendation |
|---|---|---|
| D-23 | Where does the Blueprint go in the menu, and does it open read-first? | A menu entry after Storyboard Designer; read-first with Reopen as an explicit step |
| D-24 | Option C (opt-in review before the Blueprint is approved) — build it, and where is the switch stored? | Build; store in existing JSON (no schema change); default off |
| D-25 | WP3 rule: refuse any merge that would delete a shot with an edited prompt, an audio cue, timeline clips or hand-approved status — agreed? | Yes (nothing is deleted, the director splits or edits by hand) |
| D-26 | Put the optimizer's AI `review` under the per-operation AI control (D-2), default allowed | Yes |
| D-27 | Record who approved the Blueprint/plan in the existing JSON (no schema change) | Yes |
| D-28 | Sequence: do Phase 3 now, or first close release risks R1 (state-changing GETs), R2 (error text), R3 (CORS/real devices) | Close R1–R3 first or in parallel — they affect every screen Phase 3 re-exposes, and nothing here can be deployed before they are resolved |

## 11. Required tests (new files; no existing test weakened; local test database, mock providers, network blocked)
**Backend (regression):** (1) Blueprint approve/reopen unchanged for Express: existing `blueprintPlanning`, `shotPlans`, `shotOptimizer`, `autoProduction` tests pass **unmodified**. (2) Approving a plan **refuses** a group containing a shot with an edited prompt, an audio cue, timeline clips or manual approval — and changes **nothing** (full-snapshot equality). (3) A merge never deletes a prompt the director edited, an approved generation or any media row. (4) Restore refuses when it would lose edited prompts; still works in the no-work case. (5) Plan impact preview is read-only and counts match what approval would do. (6) Reopen keeps prompts, media and timeline; re-approval re-syncs the Timeline. (7) `runFinish` with the opt-in switch stops at `review_blueprint`; without it behaves exactly as today; re-approving the screenplay never resets it. (8) Blueprint/plan approval provenance: agent vs human, forged headers ignored. (9) Optimizer `review` honours the AI control and the money limit; no other planning action reaches a provider. (10) Concurrent approve/reopen/plan-approve are serialised (reuse the per-project lock). (11) Guarded re-read refusal is shown, with no override.
**Frontend smoke (extend `app/frontend/smoke`, no new framework):** Blueprint reachable from the menu and from an old link; Overview checklist and cost estimate render; Reopen asks for confirmation; Optimizer opens only on a draft Blueprint with a clear message otherwise; plan preview lists what would be deleted and the Approve button is disabled with the reason when work is protected; AI-review button labelled as costing money; provenance text shown ("Approved by Auto Production on behalf of …"); the conflict preview from Phase 2.5; no uncaught page errors. Also a **real-server** run on a throwaway database for the new routes, as in Phase 2.5.

## 12. Risks and rollback
- **Re-exposing screens** raises the chance of someone pressing something destructive: mitigated by WP3 and by read-first.
- **Express regressions** (a project mid-flow when the redirect is removed): old links keep working; Auto Production default unchanged; each package is independently revertible (WP1 is front-end only).
- **Release risks R1–R8** are unaffected by Phase 3 and still block deployment (`23` §10).
- Rollback: each work package is a small commit series; no schema change is proposed, so rollback is a code revert.

## 13. What I did not do
No code change, no test run for Phase 3, no production access, no real AI call, no deployment; the proposal is based on reading `App.jsx`, `ProductionStudio.jsx`, `Blueprint.jsx`, `ShotOptimization.jsx`, `planning.js`, `shotPlans.js`, `autoProduction.js`, `blueprint.js`, `pipelineRoutes.js`, `server.js`, `PROGRESS.md` and the local test schema.
