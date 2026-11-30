# 18 — Director Decisions and Mandatory Corrections

> **UPDATE (Phase 2): strategic change.** CineFlow is now developed as a fully independent application; the integration-specific approvals below are **DEFERRED, not withdrawn** (historical record preserved). See `20_STANDALONE_STRATEGY.md` for what is deferred, what moves into FilmyBase-only phases, and the revised roadmap. Decisions D-13/D-14 are approved in principle for later phases, D-15 stays draft, D-16 and D-17 and D-22 are in force, D-18 and D-20 are deferred, D-19 is for investigation, D-21 stays owner-side.

**Recorded:** after the director's review of the Stage 1 audit ("Stage 1 Review Approval and Phase 1 Execution").
**Status of the contracts:** `06`, `07`, `08` are **CONDITIONALLY APPROVED — NOT FINAL, NOT FROZEN.** They must be corrected and validated (Phase 6) before being frozen. Nothing in this folder is implemented.
**This file is the single register of decisions.** Where another document in this folder disagrees, this file wins; the other document carries a pointer here.

## 1. Approved architecture
FilmyBase and CineFlow stay separate applications. FilmyBase keeps all story, screenplay and Express Production capability. CineFlow is the separate local-first Professional Production app. They talk only through a versioned Production Bridge API and offline ZIP packages. CineFlow initiates every connection. No shared database. No mandatory paid AI for CineFlow. Immutable production snapshots, explicit revision adoption. The **data contract** is shared, not source code.

## 2. Decision register (canonical identifiers)
| ID | Decision | Status | Conditions / notes |
|---|---|---|---|
| D-1 | Express stays the default mode for new and existing projects | **APPROVED** | — |
| D-2 | `professional_text_ai` default on | **APPROVED** | Each AI operation must be *individually and explicitly controllable* by the director (not one blanket switch). See §3.7 and `04`. |
| D-3 | AI Movie projects are the initial bridge source; Movie-family projects go through the existing conversion | **APPROVED** | — |
| D-3-UI | Image/Video/Audio Studio stay reachable, read-only in Professional mode where appropriate | **APPROVED** | *(Was a second "D-3" in `04`/`12`; renamed here to remove the duplicate identifier.)* |
| D-6 | Handover with incomplete preliminary shot division | **APPROVED — only via explicit director-approved override; the reason is recorded** | Override is a recorded object: who, when, why, which scenes. |
| D-9 | Streaming ZIP | **APPROVED IN PRINCIPLE: prefer a maintained streaming-ZIP dependency over a custom writer** | **Do not install yet.** Evaluate compatibility (Node 22 ESM, `adm-zip` interplay), security record, maintenance, memory profile first. Supersedes `05` §7 wording "write a store-only writer". |
| D-10 | Schema-version tracking | **APPROVED** | Non-destructive, backward-compatible (additive table; existing `ensure*Schema` functions keep working). |
| D-11 | CSRF protection for new director-facing routes | **APPROVED** | New routes only; existing routes unchanged until separately approved. |
| D-12 | AJV for JSON Schema validation | **APPROVED IN PRINCIPLE** | Introduced in the appropriate phase (6), after approval of that phase. Not installed. |
| ID-STABLE | Stable identity | **APPROVED WITH CONDITIONS** | See §3.1. No identity migration in Phase 1. |
| APPROVER | Record who approved and when | **APPROVED** | Phase 2/4 (additive). |
| CONTRACTS | Drafts `06`, `07`, `08` | **CONDITIONALLY APPROVED** | Must be corrected and validated before freezing. |

New identifiers introduced from this point (no clashes): D-13 onwards (listed in §6).

## 3. Mandatory corrections — ledger
Legend: **APPLIED-DOC** = written into the documents now; **APPLIED-DRAFT** = reflected in the draft schema/sample and validated; **DEFERRED(n)** = needs roadmap Phase *n*; **OPEN** = needs your answer.

### 3.1 Permanent identity — APPLIED-DRAFT (schema), DEFERRED(4) (implementation)
Six things are now kept separate in `06` (`identity` definition): **permanent identity** (`uid`), **display code** (`code`), **screenplay order** (`order`, a separate field on scenes/dialogue — never part of identity), **content revision** (`revision`), **source database identity** (`sourceId`) and **lineage** (new `lineage`: `origin`, `predecessorUids`, `reconciliation`). Rules (design, not implemented):
1. A uid is **never reassigned** to unrelated content. Inserting, deleting, moving or renaming a scene must not silently shift identities.
2. **Reconciliation** (Phase 4): on re-analysis, match old → new scenes in this order: (a) exact `fb-content-v2` fingerprint; (b) same lineage chain after a recorded move/rename; (c) similarity candidates above a threshold. (a)/(b) auto-match; (c) and any tie are marked `ambiguous_pending` and **need director confirmation**; no match = `new`. Unmatched old scenes are `retired`, never deleted, never reused.
3. Existing numeric database ids, existing `production_*` rows and generated media stay exactly as they are. **No identity migration in Phase 1.** Phase 4 adds uids additively and backfills 1:1 from current rows (the first backfilled uid is *recorded as `lineage.origin = "imported"`*), so history is preserved.
4. Until Phase 4 ships, exports must declare `capabilities.identityStability = "positional"` and CineFlow must warn before adopting later revisions (field added to `06`; was missing).
5. **Verified fact that shapes this** (`screenplayAnalysis.js:182-258`): scene identity today is `source_key` = `b{beat}s{scene}` (or `n{number}`); screenplay position is tracked separately in `order_index`; translations are keyed by `scene_key` + `source_hash` (`aiMovieLanguage.js:22-28`) — so a positional shift also breaks the Odia/Hindi link. Phase 4 must re-key translations through the uid mapping, additively.

### 3.2 Multilingual screenplay integrity — APPLIED-DOC (spec), DEFERRED(4/6) (implementation)
Odia, Hindi, English are first-class. Original text is preserved byte-for-byte: **no silent translation, no Unicode normalisation (NFC/NFD kept as authored), no whitespace rewriting** inside text. Revision detection must see: original dialogue, translations, speaker, parentheticals, V.O./O.S. extensions, action text, scene headings, scene order, cinematic instructions.
**Verified compatibility finding:** the legacy FilmyBase hash is `sha256(kind|speaker|e.text)` per element and `sha256(JSON[heading, element hashes])` per scene (`screenplayAnalysis.js:148, 195`). It therefore **does not cover** parentheticals, extensions, labels, the other language side (`text_hi` when both exist), translations, scene order, location/time fields or cinematic instructions. Consequences: an Odia-only edit, a changed parenthetical, a V.O.→O.S. change or a reorder is **invisible** to the legacy hash.
**Proposal (versioned, additive):** a new algorithm `fb-content-v2` defined in `11` Appendix A over a canonical-JSON object that includes all the above; stored alongside — **the legacy `content_hash` is never replaced or silently reinterpreted**; both are exported (`contentHash` legacy, `contentFingerprint` v2) and both algorithm names are declared in `capabilities.fingerprintAlgorithms`. Existing projects are fingerprinted with v2 lazily (computed on export or on next analysis), without changing any stored legacy value.

### 3.3 AI-first casting — APPLIED-DOC / APPLIED-DRAFT
CineFlow uses mostly synthetic characters and a few real actors (e.g. hundreds of characters, ~10 real artists — illustrative only, **no limit implied anywhere**). The `character` definition now states: no field implies a real actor; casting decisions, real-actor assignment, synthetic identity, visual variants and production references are CineFlow-owned and neither exported nor required. FilmyBase exports narrative information only (name, aliases, description, states, appearance counts, scenes, speaker names). `projectSettings.castOriginRule` is FilmyBase's own *cast-origin* setting and is exported as informational only.

### 3.4 Audio-first production — APPLIED-DOC / APPLIED-DRAFT
Every speaking character gets independently prepared dialogue audio (real performance, human dubbing, AI voice, imported). Approved audio must exist before the matching final video generation. Contract consequences: FilmyBase durations are *preliminary estimates* (`isEstimate: true`, method named); **actual audio duration, voice identity, final dialogue timing and lip-sync references are CineFlow-owned**; the contract does not assume the video model speaks the dialogue. `dialogueLine.audioReferences` lists only audio FilmyBase itself already generated (currently Gemini TTS or an imported file) and is optional.

### 3.5 Professional aspect ratios and resolutions — APPLIED-DRAFT
`projectSettings.aspectRatio` is now **any** `width:height` string (pattern-validated), so 16:9, 9:16, 1:1, 4:3, 3:4, 2.39:1, 1.85:1, 2.00:1 and custom values (e.g. 21:9, 5:4) all validate (tested). A new `projectSettings.resolutions` separates **source**, **generation** and **delivery** resolution. FilmyBase records none of these today beyond an aspect ratio, so they export as `null` and are listed in `missingData`. No Gemini/Veo limit is imposed on CineFlow: `capabilities.expressPipeline` describes FilmyBase's own pipeline and is labelled so.

### 3.6 Contract consistency — APPLIED (this phase) with open items
**Done and checked (see `19` §3):**
- `identityStability` added to `capabilities` (required); `fingerprintAlgorithms` added.
- `07` status-report enum now includes `adopted`, `rejected`, `deferred` (previously `11` used them but `07` forbade them).
- Duplicate decision ID `D-3` resolved (D-3 / D-3-UI).
- 06 sample, 06, 07, 08 revalidated together (`19` §3).
- Test count corrected (838 → 858, from an actual run).
**Terminology fixed here:**
- *Handover state* (per project): `not_ready, ready, exported, acknowledged, superseded_by_changes, withdrawn` — identical in `04` and `07`.
- *Snapshot state* (per revision): `published`, `superseded` (a newer revision exists), `withdrawn`. (`11` previously used "superseded" for both ideas.)
- *Status report* (CineFlow→FilmyBase): `acknowledged, imported, in_progress, completed, import_failed, adopted, rejected, deferred`.
- *Schema validation* = structure/types/enums (JSON Schema, AJV later). *Semantic validation* = a separate pass (see below). They are two named steps in `14`.
**Semantic validation requirements (to be built in Phase 6, not before):** every entity reference resolves (`sceneUid`, `characterUids`, `dialogueUids`, `shotUids`, `referenceUids`, relationships); no duplicate `uid` or `code` inside a kind; scene↔dialogue↔shot relationships are symmetric; scene `order` values unique and contiguous; approval records consistent with the entities they name (`recordedInSource:false` ⇒ `by/at` null); each file's SHA-256 in the manifest matches; `blueprintFingerprint` recomputes; speaker matches reference real characters; `existingReferences[*].media.packagePath` exists in the package.
**Canonical JSON fingerprint:** specification and **9 cross-language test vectors** in `11` Appendix A. A Python and a Node implementation produced identical output on all 9 (see `19` §3). This specification is a DRAFT until frozen with the contract.
**Remaining inconsistencies I know of (deliberately not hidden):** (a) `08`'s fingerprint object accepts any algorithm string while `06` pins `blueprintFingerprint` to `sha256-canonical-json-v1` — acceptable because `08` is a looser envelope, to be tightened at freeze; (b) `06` language lists are fixed to `en/hi/or`; adding a fourth language is a minor-version change, not yet designed; (c) the OpenAPI document references `06` via a relative `$ref` file, which some OpenAPI tooling does not resolve — to be confirmed with a real tool in Phase 6 (unverified).

### 3.7 Professional-mode safety — APPLIED-DOC (design), DEFERRED(5)
**Verified entry points** (from the code, `19` §4): paid media can only be created by `createGenerationService().start()` (`generations.js:262`), reached only through `generateReference / generateVoice / generateKeyframe / generateTake` called from `POST /api/production/:projectId/generate` (`pipelineRoutes.js:323-345`, batch up to 100 targets). Only `generations.js`, `pipelineRoutes.js` and `providers.js` reference the image/video/speech provider functions. Jobs run in an **in-process queue** (`enqueue`/`pump`, `generations.js:219`); **there is no durable queue**, and `failStaleGenerations` (`generations.js:67`) marks anything "running" at boot as *failed* even though the provider may already have billed.
Requirements for Phase 5 (design):
1. **One guard inside `start()`** (covers direct requests, batch loops, retries and any background caller) plus a route-level check for a clear message. A second guard in `generateReference/Voice/Keyframe/Take` is not needed if `start()` is the only way to a provider; add a unit test that proves it by trying every exported generate function.
2. **Mode switch with work in flight:** switching Express → Professional is **refused with a plain explanation** while any `production_generations` row is `running` (or any export job is running), showing count and estimated cost, offering: *wait*, or *let them finish* (mode flips when the last one ends), or *cancel* **only on explicit director confirmation, recorded**. Never silent cancel, never duplicate, never abandon a billable request.
3. **Restart hazard (pre-existing, flagged):** a restart during a paid request turns it into "failed" while it may still be billed. Phase 2 should record the provider operation id (where the provider returns one) so the director can check for billing. UNVERIFIED whether the provider returns a durable id for images/speech.
4. **Background automation:** Auto Production finishing steps are gated (`04` §5.1); `auto_pipeline_runs` (the older Movie-family pipeline, `server.js:8932`) is not on the generation service; whether it reaches a paid provider is **UNVERIFIED** and must be checked in Phase 5 before the guard is called complete.
5. **Per-operation AI control (D-2):** the director gets explicit, individually switchable controls per text-AI operation (shot division AI, frame descriptions, Cinematic Director, extraction, language tools, Adu), default allowed, each recorded. Not a single blanket flag.
6. **Creative approval is never automatic in Professional mode** (nine locations listed in `02`).

### 3.8 Security — APPLIED-DOC
Mandatory: project-scoped credentials (allow-list per integration, enforced on every query). **Media access must verify both project membership and snapshot membership**: a media id is served only if it is referenced by a snapshot of that project *that the token may read* (a media file that exists in the project but was never part of a published snapshot is not retrievable through the bridge). Also reviewed and specified in `10`: revocation (checked on each request, ≤ 30 s), rate limiting, archive extraction limits (entries, total bytes, path rules, nesting), checksum validation (every file), audit logging. **No production credentials and no private screenplay content in diagnostic reports or Git commits** — the diagnostic procedure in `19` §6 prints counts and ids only, never script text, and test fixtures are synthetic.

## 4. Revised implementation order (replaces `13`)
1. Safety net and baseline verification (**this phase**)
2. Screenplay approval and production synchronisation repairs
3. Blueprint and Shot Optimizer restoration
4. Permanent identity and multilingual integrity
5. Production mode selection
6. Blueprint contract and snapshot validation
7. Offline ZIP export
8. Secure Production Bridge API
9. Integration UI and revision management
10. Regression testing and security verification
11. Final CineFlow handover specification
12. Separate CineFlow development
13. End-to-end pilot production
**Every phase requires separate director approval.** Phase 1 authorisation does not extend to Phase 2.

## 5. What Phase 1 changed
Documentation only (this folder) plus `06`/`07`/`17` draft corrections. No application code, database, branch or remote was touched. Details and evidence: `19`.

## 6. Decisions still needing your approval
| ID | Question | Recommendation |
|---|---|---|
| D-13 | Approve the identity reconciliation strategy in §3.1 (exact → lineage → similarity-with-confirmation, retire never reuse) as the Phase 4 design | Yes |
| D-14 | Approve `fb-content-v2` (canonical-JSON of all content incl. translations, parentheticals, extensions, cinematic instructions) and keeping legacy `content_hash` untouched | Yes |
| D-15 | Approve the canonical JSON rules in `11` App. A (integers only, no Unicode normalisation, UTF-16 key order) as the contract fingerprint spec | Yes |
| D-16 | Phase 2 scope and file list in `19` §9 | Review, then approve |
| D-17 | Approver recording: store inside the existing `stage_status` JSON (no migration) in Phase 2, move to proper columns in Phase 4 | Yes |
| D-18 | Blocking a mode switch while paid jobs run (§3.7.2) | Yes |
| D-19 | Record the provider operation id for billable jobs (§3.7.3), if the provider supplies one | Yes, investigate first |
| D-20 | Streaming-ZIP library shortlist evaluation (no install) as the first task of Phase 7 | Yes |
| D-22 | Should *Approve all* / last-beat approval also start Auto Production (as the normal stage-approve route does), or only register production data? | Only register production data (free); keep Auto Production an explicit action |
| D-21 | Who runs the owner-side diagnostics and backup checks (`19` §5–6) | You (or whoever holds the Supabase/Render logins) |


## 7. Phase 2 status of each integration-specific approval (added)
| Item | Status |
|---|---|
| D-3, D-3-UI, D-6 (handover override), D-9 (ZIP library), D-10 (schema-version table for bridge), D-11 (CSRF for bridge routes), D-12 (AJV for contract), contracts `06/07/08`, bridge security rules | **DEFERRED** — preserved for a possible future export/integration |
| D-1/D-2 (mode defaults), Professional mode, mode-switch rules (D-18) | **DEFERRED** |
| D-13, D-14 | approved in principle, Phase 5 |
| D-15 | draft, future use |
| D-16, D-17, D-22 | **in force (Phase 2)** |
| D-19 | investigate in Phase 6 |
| D-20 | deferred |
| D-21 | owner-side |
