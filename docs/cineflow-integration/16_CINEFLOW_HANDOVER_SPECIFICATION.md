# 16 — CineFlow Handover Specification

> **Director review (Phase 1):** decisions, corrections and terminology are recorded in `18_DIRECTOR_DECISIONS.md`, which wins on any conflict. Contracts remain DRAFT, conditionally approved, not frozen.

**Audience:** a separate Claude Code session building **CineFlow AI**, a local-first macOS app, who has **no access to the FilmyBase repository or database**.
**Status:** DRAFT. Everything below is a *proposal pending the director's approval*. Nothing is implemented in FilmyBase yet. Where something is unverified it says so. Files referenced (`06`, `07`, `08`, `17`) sit next to this one; copy them into your project.

## 1. What FilmyBase is
A web app (React front end on Vercel, Node/Express back end on Render, PostgreSQL on Supabase, Google Gemini/Veo for AI) used by the director's team to write stories and screenplays, and to plan AI-based film production. Its *AI Movie* project family carries the screenplay, scenes, dialogue, characters/props/environments, preliminary shot lists and director-approved cinematic directions. It supports English, Hindi and Odia text (Odia only via a separate translation store).

## 2. What CineFlow is (your product)
A separate, local-first Mac app (data on the director's SSD, no cloud dependency for core work) that owns professional production: casting, lookbooks, costume/makeup/environment variants, voice identity, audio-first dialogue, chroma-key shoots, final shot division, dynamic keyframes, ChatGPT-project and Kling workflows, animatic, generation-job management, cost analytics, DaVinci export. **Not in FilmyBase. Do not expect FilmyBase to do these.** No mandatory paid API.

## 3. Ownership
| FilmyBase is the source of truth for | CineFlow is the source of truth for |
|---|---|
| story bible, screenplay text, original dialogue, narrative characters, narrative scene identity and order, screenplay versions, **preliminary** shots, cinematic-direction proposals | casting, lookbooks, costume/makeup variants, environment variants, dialogue audio, final shot division, keyframes, chroma footage, prompts and generated media, final approvals, costs, timeline, local storage |
Rule: FilmyBase never edits CineFlow data; CineFlow never writes FilmyBase narrative data.
**Casting model (director-stated):** CineFlow is AI-first — mostly synthetic characters, a small number of real actors (illustratively ~10 real artists for hundreds of characters; *not a limit*). FilmyBase exports **narrative** characters only and never assumes a character needs a real actor.
**Audio-first (director-stated):** every speaking character has independently prepared dialogue audio (real performance, human dubbing, AI voice, imported). Approved audio exists **before** the matching final video generation. FilmyBase durations are preliminary estimates; CineFlow owns actual durations, voice identity, final timing and lip-sync references. Do not assume the video model speaks the dialogue.
**Formats:** any aspect ratio (16:9, 9:16, 1:1, 4:3, 3:4, 2.39:1, 1.85:1, 2.00:1, custom). Source, generation and delivery resolution are separate. FilmyBase's Gemini/Veo limits do not bind CineFlow.

## 4. Connection model
- **You initiate every connection.** FilmyBase never calls you; there is no inbound path to the Mac.
- Two transports, **one schema**: (a) REST pull from the Production Bridge API (`07`); (b) offline ZIP (`08` manifest + `06` blueprint). Support both; ZIP first (needs no credentials).
- Immutable numbered snapshots. You **adopt** a revision explicitly (`11` logic restated in §9). No live sync.

## 5. Authentication (REST)
Bearer token `fbb_…` created by the director in FilmyBase (shown once). Send `Authorization: Bearer <token>`, `X-Bridge-Client: CineFlow/<version>`, `Accept-Schema: 1`. Store the token in macOS Keychain; never in project files/logs. Scopes: `blueprint:read`, optionally `status:write`. 401 = bad/revoked token; 404 may mean "not granted" (indistinguishable from nonexistent). Respect `429` + `Retry-After`. Server host URL is **not recorded here**; the director supplies it.

## 6. Endpoints (summary — `07` is authoritative)
`GET /health`, `/capabilities`, `/projects`, `/projects/{id}/blueprint[?revision=n]` (ETag, `If-None-Match`), `/assets`, `/scenes`, `/revisions`, `/revisions/{n}/diff?against=m`, `/export[?media=none|references]`, `/media/{mediaId}` (Range), and `POST /projects/{id}/production-status` (`Idempotency-Key` header + `reportId`).
Behaviour: `404` for not-granted; `409` handover state/revision conflict; `410` withdrawn; `413` use `media=none`. Verify every downloaded file against the `sha256` in the snapshot/manifest.

## 7. The blueprint (`06`)
Top-level: `schemaVersion` (currently `1.0.0-draft`; **refuse unknown major versions politely and tell the user to update**), `exportId`, `sourceProjectId {id, uid}`, `projectCode`, `exportedAt`, `screenplayVersion`, `screenplayFingerprint`, `blueprintFingerprint {algorithm, value}`, `projectSettings`, `storyBible`, `screenplay`, `characters`, `costumes`, `props`, `environments`, `scenes`, `dialogue`, `preliminaryShots`, `cinematicDirections`, `assetRelationships`, `continuityHints`, `existingReferences`, `approvals`, `productionIssues`, `capabilities`, `revisionMetadata`, `missingData`.
Key rules:
1. **Identity:** each entity has a stable `uid` (UUID). Codes (`SC001`, `D004`, `SH002`, `CHAR001`) are labels that may be renumbered — **key your records on `uid`**, keep a `uid → your id` map. `capabilities.identityStability` (`positional | content_aware | director_confirmed`) tells you whether scene identity is still derived from screenplay position (true for all FilmyBase builds until roadmap Phase 4): if `positional`, warn the director before adopting later revisions. Each entity also carries `lineage` (how its identity arose) and, once available, `contentFingerprint` (`fb-content-v2`); never assume a `code` is stable.
2. **Localized text** is `{en, hi, or}`; any may be `null`. Odia comes from a separate store in FilmyBase; a line's `originalLanguage` may be mislabelled `en` by FilmyBase's detector — honour `languageWarning` and the actual script of the text.
3. **Durations are estimates** unless `isEstimate:false`; `measuredDuration` fields are for later use. FilmyBase estimates ≈ 65 ms per character (min 700 ms). Real durations come from your audio-first step.
4. **Absent data is never invented.** Check `missingData`. Examples absent today: costume-to-scene mapping, makeup, structured relationships, story chronology (only screenplay order is known), approver identity for most approvals.
5. **`speakerMatch`** (`matched|ambiguous|unmatched`) + `speakerCandidates`: ambiguous speakers need the director.
6. **`preliminaryShots`** are a *plan, not a lock* — you decide the final division. `optimisation.mergedFromShotCodes` lets you un-merge.
7. **`approvals`**: `recordedInSource:false` means FilmyBase has no actual record (do not present as human-approved). `autoApproved:true` marks machine approvals.
8. **`existingReferences`** are images FilmyBase already generated; optional to use; fetch by `/media/{mediaId}`; no Drive URLs exist.
9. Fingerprints: `blueprintFingerprint.algorithm` is named (`sha256-canonical-json-v1`, specified in `11` Appendix A: RFC 8785-style canonical JSON, UTF-16 key order, integers only, **no Unicode normalisation**, excluding `exportId`, `exportedAt`, `revisionMetadata`, `blueprintFingerprint`). **Run the 9 test vectors in `11` Appendix A before trusting your implementation**, then recompute and compare after import.
10. The sample `17_SAMPLE_PRODUCTION_BLUEPRINT.json` is **synthetic** (project "SAMPLE"), validated against `06`; use it for tests, never as real content.

## 8. Offline ZIP (`08`)
Name `FILMYBASE_<projectCode>_BLUEPRINT_V<rev 3 digits>.zip`. Contains `manifest.json` (package id, schema version, project, snapshot ids/fingerprints, file list with bytes+SHA-256, `missingOptionalFiles`), blueprint JSON parts, `screenplay.md`, `README.md`, `references/…`. **Reader safety:** reject entries with absolute paths or `..`; cap entry count and total bytes (advised in the manifest `reader` block); verify each SHA-256; never execute anything in the package; treat missing optional files as expected, required files missing as failure. Prefer streaming extraction.

## 9. Revision handling (CineFlow side)
Poll `/revisions` on request (and optionally on a timer ≥ 5 min). On a new revision: fetch diff; show the director what changed **in things you own** (stale audio for changed dialogue, shots for removed scenes); let them adopt all / selected / defer / reject; never delete your work silently — flag *needs review*; keep orphaned footage in an "orphaned" bin; keep your uid map; report outcome with `POST production-status` (`acknowledged`, `imported`, `in_progress`, `completed`, `import_failed`) — counts only, never media, prompts or costs. Offline users never produce an acknowledgement; allow "mark imported manually".

## 10. Suggested internal architecture (non-binding)
Local SQLite (or similar) project store; importer module with schema-version gate; mapping table; job queue for generation with local cost ledger; adapters for ChatGPT-project/Kling workflows as *manual-assist* first (no paid API required); read-only mirror of the imported blueprint kept separately from your editable data so re-import is a clean diff.

## 11. Testing your importer
Validate the sample against `06` (Draft 2020-12). Build a **mock bridge** serving the sample for `/blueprint`, `/revisions`, `/diff` before touching a real server. Test: unknown schema version, hash mismatch, withdrawn (410), 429 backoff, ZIP traversal attempt, missing optional files, ambiguous speakers, Odia text round-trip (UTF-8, NFC).

## 12. Constraints and unknowns you must respect
- All contracts here are **DRAFT**; ask the director before relying on a field marked unverified.
- FilmyBase's server URL, real token and a real project are **not** provided in this document.
- Provider capability facts inside `capabilities` (Express pipeline limits such as Veo durations 4/6/8 s, 5 reference pictures) describe **FilmyBase's** pipeline, are estimates, and were never verified against live providers — do not assume they apply to Kling or ChatGPT.
- Do not call FilmyBase endpoints other than `/api/bridge/v1/*`.
- Do not build features into FilmyBase; request changes through the director.

## 13. Open questions for the director (also in `13` and `18` §6)
Identity stability timing (Phase 2); whether unshot scenes may be handed over; host URL; token expiry policy; whether CineFlow may later *propose* narrative edits back (not in v1).
