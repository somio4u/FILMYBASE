# 14 — Test and Acceptance Plan

> **Director review (Phase 1):** decisions, corrections and terminology are recorded in `18_DIRECTOR_DECISIONS.md`, which wins on any conflict. Contracts remain DRAFT, conditionally approved, not frozen.

**Status:** DRAFT. **Nothing in this plan has been executed for the bridge** (not built). Only the schema checks in §6 were run, in Stage 1.

## 1. Test levels
| Level | What | Needs paid AI? |
|---|---|---|
| Unit | canonical JSON + hashing, uid assignment, readiness validator, speaker matching, duration estimators, path sanitiser | no |
| Integration (real Postgres) | snapshot builder on seeded projects; immutability trigger; state machine; migration idempotency (run `ensureBridgeSchema` twice) | no |
| Contract | every response validated against `06`/`07`/`08`; golden sample `17` | no |
| Mock-provider | Express flow with the existing Gemini mock (existing suite pattern) | no |
| Security | token scopes, revoked/expired token, project isolation, enumeration (uniform 404), traversal names, rate limit, replayed status | no |
| Manual acceptance | director walkthrough (§5) | no |
| Real-provider | **out of scope** for the bridge; Express providers remain UNVERIFIED live (`00`) | yes — not run |

## 2. Regression guard
The existing suite (858 tests at the Phase 1 baseline run, all passing; earlier recorded as 838 before tests were added; one known flaky money-limit test was re-run alone and in full) must pass **unmodified** at every phase. One known flaky test (money limit) is tracked.

## 3. Key scenarios
1. Express project untouched: all existing routes behave identically.
2. Professional project: `generate` for each kind → 409 `professional_mode`; `autoApprove` ignored; no auto-approval of directions/blueprint.
3. Mismatch repairs (Phase 2): draft copy; last-beat approve; converted project; empty `stage_status` → not shown as approved; stale message not displayed.
4. Handover: each precondition failing blocks "Send"; success creates revision 1; repeat → same revision; edit → `superseded_by_changes`; revision 2 distinct hash.
5. Snapshot consistency under concurrent edits (REPEATABLE READ).
6. Odia dialogue present and correct (production tables have no Odia column; taken from `ai_movie_screenplay_translations`).
7. Bridge auth matrix: no token 401; session token 401; other-project 404; scope missing 403; revoked 401 immediately.
8. Media: other project's `mediaId` → 404; range request; sha256 matches.
9. ZIP: manifest hashes verify; `missingOptionalFiles` honest; entry names safe; memory flat on a 1 GB synthetic.
10. Idempotent status writes; illegal transition → 409.
11. Migration: run twice; backfill leaves 0 null uids; rollback leaves old code working.
12. Long actions show progress and survive reload (`CLAUDE.md` rule).

## 3b. Additional required tests (director review)
13. **Schema vs semantic validation** are separate steps: schema (AJV) first, then the semantic checks listed in `18` §3.6 (references, duplicates, symmetry, order, approvals, checksums); each has its own negative tests.
14. **Canonical JSON:** the 9 vectors in `11` App. A pass in every implementation (FilmyBase Node, a Python reference, and later CineFlow).
15. **Identity:** insert a scene in the middle; delete one; move one; rename one — no uid is reassigned to unrelated content; ambiguous matches surface as `ambiguous_pending`; existing database ids and media are untouched.
16. **Multilingual revision detection:** change only an Odia line / only a parenthetical / only V.O.→O.S. / only the scene order / only a cinematic instruction — each changes the v2 fingerprint; the legacy hash is unchanged where the legacy algorithm cannot see it; original text round-trips byte-for-byte (NFC/NFD preserved).
17. **Aspect ratios:** every ratio in `18` §3.5 plus a custom one validates; garbage is rejected.
18. **Mode switch with running jobs:** refused with explanation; "let finish" flips after the last job; "cancel" requires recorded confirmation; no duplicate provider call; a unit test calls every exported generate function in Professional mode and expects 409.
19. **Media authorisation:** a media id of the right project but absent from every readable snapshot → 404.
20. **Archive limits:** zip bomb, absolute path, `..`, duplicate case-variant names, nested archive, symlink → rejected by the reference reader.

## 4. Acceptance criteria (director)
Existing projects open and behave as before; one real project round-trips to a ZIP that CineFlow-spec checker accepts; mismatch symptoms gone; no secret in any export; Money Meter unaffected.

## 5. Manual script
Create synthetic project → approve screenplay → extract assets → review directions → (optional) optimizer → approve plan → Send → download ZIP → verify with checker → edit a line → see "superseded" → send revision 2 → view diff.

## 6. Checks actually run in Stage 1
- `06_PRODUCTION_BRIDGE_CONTRACT.json` validated as a JSON Schema (Draft 2020-12): **passed**.
- `17_SAMPLE_PRODUCTION_BLUEPRINT.json` validated against `06`: **passed, 0 errors** (synthetic data; this proves the schema accepts the sample, not that FilmyBase can produce it).
- `07` parsed as YAML (11 paths): **passed**. `08` validated as JSON Schema: **passed**.
- Application test suite: run in Phase 1 with mock providers on a local disposable database: **858 passed, 0 failed, 0 skipped** (`19` §3). No application code was changed.

## 7. Tooling suggestion
Reuse the existing test runner; add `ajv` (or Python `jsonschema` in CI) for contract tests — dependency to be approved (D-12).
