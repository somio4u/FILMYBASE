# 13 — Implementation Roadmap

> **Director review (Phase 1):** decisions, corrections and terminology are recorded in `18_DIRECTOR_DECISIONS.md`, which wins on any conflict. Contracts remain DRAFT, conditionally approved, not frozen.

**Status:** DRAFT. Each phase is a separate approval; nothing starts without the director's go-ahead. Sizes are rough **estimates** (UNVERIFIED), in focused working sessions.

**Recommended reorder vs the brief:** repair first (truthful state, stable identity), *then* contract/bridge — otherwise CineFlow would import unreliable data.

| Phase | Goal | Contents | Exit criteria |
|---|---|---|---|
| 1 | Safety net and baseline verification | repo safety, docs updated, environment check, backup/restore preparation, baseline tests, owner-side diagnostics, Phase 2 proposal | **this phase — report `19`** |
| 2 | Screenplay approval and production synchronisation repairs | exact list in `19` §9 | regression tests; counters match DB; no invented approvals |
| 3 | Blueprint and Shot Optimizer restoration | reachable UI entry (`App.jsx:9230`, `:14554`); stop `runFinish` from auto-approving the Blueprint in a way that blocks plan approval/restore (Express keeps its default behaviour, decided in that phase) | director can open, approve, restore a plan |
| 4 | Permanent identity and multilingual integrity | uids + lineage, reconciliation with director confirmation, `fb-content-v2`, translations re-keyed additively | scenarios in `14` §3b 15–16 |
| 5 | Production mode selection | `production_mode`, guard in `start()`, in-flight-job rule, per-operation AI controls, Auto Production branch | Express tests unmodified and green; Professional refusals tested |
| 6 | Blueprint contract and snapshot validation | freeze `06/07/08` after correction, AJV (D-12), semantic validator, snapshot builder, immutable table, handover state machine | sample validates; semantic negatives fail correctly |
| 7 | Offline ZIP export | evaluate streaming-ZIP library (D-9, no install before approval), manifest `08`, reader limits | package round-trips; hashes verify; bounded memory |
| 8 | Secure Production Bridge API | tokens, project-scoped credentials, routes `07`, snapshot-membership media, rate limit, audit | security tests (`14`) |
| 9 | Integration UI and revision management | handover panel, override dialog, integrations admin, diff/revisions, status reports | manual acceptance script |
| 10 | Regression and security verification | full suite, security checklist, CSRF on new routes (D-11), restore drill (`15`) | all green, report written |
| 11 | Final CineFlow handover specification | refresh `16` from the frozen contract | director sign-off |
| 12 | Separate CineFlow development | own repository, against a **mock bridge** first | out of FilmyBase scope |
| 13 | End-to-end pilot production | one real short project via ZIP, then REST | director sign-off |

**Dependencies:** 2 → 3 → 4 → 5 → 6; 7 can precede 8 (no credentials needed). **Every phase requires separate director approval.** Time estimates from the earlier draft were guesses and are withdrawn until Phase 2 sizing is measured.
**Deploy rule (project standing rule):** merging to `main` only on the director's explicit "Deploy karo" after the full `npm test` suite passes. Each phase is a small commit series on its own branch, committed only when the director allows it.
**Risk register:** `02` §R-1…R-12.
