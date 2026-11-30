# 03 — Module Audit, Classification and Reuse

> **Director review (Phase 1):** decisions, corrections and terminology are recorded in `18_DIRECTOR_DECISIONS.md`, which wins on any conflict. Contracts remain DRAFT, conditionally approved, not frozen.

**Status:** DRAFT. Classification vocabulary (per the brief): **RETAIN**, **REPAIR**, **EXTEND**, **EXTRACT_SHARED**, **LEGACY_OPTIONAL**, **NOT_REQUIRED_FOR_CINEFLOW**. No module is to be deleted or modified by this stage. Evidence: audit findings from read-only reviews (file names given); items I re-checked are in `00` §11. "Tests" = existing test files that cover the module.

Context used for classification: CineFlow (separate, local-first) takes over professional production (casting, voice, final shot division, keyframes, external video generation, animatic, local storage, DaVinci export). FilmyBase keeps story, screenplay, asset extraction, directions, preliminary shots, blueprint preparation, **and** its existing automated "Express" production.

## 1. Module table (backend)

| Module | Responsibility | Key inputs → outputs | Tables / routes | External dependency | Main limitation | Integration suitability | Risk (callers / tests) | Class |
|---|---|---|---|---|---|---|---|---|
| `server.js` | Express monolith, route hub, auth, startup chain | HTTP → JSON | ~460 routes across files; startup `ensure*Schema` chain | Gemini/Vertex, Drive | 22k-line monolith; `listen` on import so no test starts it | Host for new bridge routes (register via a separate module) | very high / indirect | **RETAIN** |
| `production.js` | Asset dossier: ingest agent output, mint `CHAR/PROP/LOC/OTH` codes, human edits win | `ai_movie_projects.assets` → `production_assets` | `/import`, `/assets`, `/issues`; `production_assets`, `production_agent_imports`, `production_issues` | none (extractor is Gemini upstream) | codes `max+1` per kind; `review_status` never written; renames create new assets unless old name is an alias | **High** — canonical source for characters/props/environments | 6 callers / ~22 test files | **EXTRACT_SHARED** (publish identity + hash rules as data contract; keep module) |
| `screenplayAnalysis.js` | Screenplay → scenes + dialogue; `SC/D` codes; scene↔asset links | beats or pasted text → `production_scenes/_scene_elements/_scene_assets` | `/analyze-screenplay`, `/scenes`; `source_key` positional | none | **positional scene identity**; hashes exclude Hindi/parenthetical; no Odia slot | **High** — richest scene/dialogue data | 6 callers / ~15 tests | **RETAIN** (repair list in `13` Phase 2) |
| `screenplayParse.js` | Heading parser, language guess, beats→scenes | text → parsed scenes | — | none | Devanagari-only language guess | Medium (heading rules reusable as contract) | few | **RETAIN** |
| `blueprint.js` | Screenplay versions, blueprint rows, **Shot Manifest** read model | DB → manifest | `/manifest`, `/screenplay-versions`, `/blueprint/sync` | none | manifest is live, not a snapshot; lacks dialogue text, heading data, descriptions | **High** — closest existing export shape | 9 callers / 4 tests | **EXTEND** (add immutable snapshot + serializer) |
| `shots.js` | Shot division (AI/script/rules), links, approve | scene → `production_shots` | ~12 routes | text AI via injected `textJson` | **`SH` codes `MAX+1` → reused after deletes**; numeric ids unstable after restore | **High** — the preliminary shot plan | 7 callers / ≥14 tests | **REPAIR** (never-decreasing counter or uid before external reliance) |
| `shotOptimizer.js` | Pure merge/cost engine | shots → plan | none | none (env: `VEO_*`) | Veo 4/6/8 s model; retry rates provisional | Low | 1 chain / 1 test | **LEGACY_OPTIONAL** |
| `shotPlans.js` | Persist/approve/restore optimisation plans, generation units | plan → merges | `/shot-plans*`, `/generation-units` | review via text AI | refuses while blueprint approved; restore re-ids shots; project-wide generation check | Low–Medium (`merged_from`, `beats`, baseline as provenance) | 2 callers / 1 test | **LEGACY_OPTIONAL** (keep columns readable) |
| `generationUnits.js` | Shot→unit lookups | — | `production_generation_units` | none | N+1 query | Low | 5 callers | **LEGACY_OPTIONAL** |
| `planning.js` | Prompt planning, **validateBlueprint**, approve/reopen, estimate, prompts PDF route | DB → validation | `/blueprint*` | none | validation coupled to Express prompts; `shot_fingerprint` ignores content unless `revision` moves | Medium — checklist reusable as "export readiness" | 4 callers / 5 tests | **EXTEND** |
| `prompts.js` | Immutable prompt versions + staleness | — | `production_prompts` | none | `hashInputs` not key-order canonical | Low | 3 callers | **RETAIN** |
| `promptsPdf.js` | Image-commands PDF for manual round-trip | — | `/image-prompts.pdf` | pdfkit (Helvetica: no Indic glyphs) | wrong format for machines | Low | 1 caller | **LEGACY_OPTIONAL** |
| `generations.js` | Prompt builders + paid image/voice/video jobs, review, spend | prompts → media rows | `/generate`, `/generations`, `/review`; `production_generations` | Gemini image/TTS, Veo | estimates only; failed attempts unrecorded; no blueprint gate | Medium — approved media + review state exportable; logic not | 5 callers / ≥6 tests | **RETAIN** |
| `providers.js` | Gemini image/speech/Veo clients, auto model rescue | — | none | Google | auto-upgrade makes outputs less reproducible | Low | 1 caller / 8 tests | **RETAIN** (Express only) |
| `pictureNames.js` | `CHAR001_Name`, `SC001_SH003` filename grammar | — | — | none | prefixes accepted: `CHAR|PROP|PGRP|LOC|ENV|OTH|OTHER|ITEM` | **Medium** — the code grammar is part of the identity contract | 3 callers / 1 test | **EXTRACT_SHARED** |
| `pictureImport.js` | Match returned pictures/ZIP to assets/shots by code | files → approved/pending versions | `/import-pictures` | adm-zip | PNG/JPG/WebP only; no zip-bomb limit; matches by code (positional risk) | Medium — possible return channel | 1 caller / 1 test | **RETAIN** (add limits when reused) |
| `frameDescriptions.js` | AI-written full first-frame text + head-count | shots → `frame_description`, `frame_people` | `/shots/write-descriptions` | text AI | overwrites asset links; does not bump `revision` | Medium (keyframe intent) | 2 callers / 2 tests | **EXTEND** |
| `spectacleDirector.js` | Cinematic Director proposals (never overwrites) | scenes → `ai_movie_cinematic_items` | `/cinematic/*` | Gemini Pro | `scene_key` positional; staleness by text hash | **Medium–High** — approved directions are a unique dataset | 1 chain / 2 tests | **RETAIN** (export approved, non-stale items) |
| `autoProduction.js` | prepare / shots / finish orchestration | HTTP loopback | `/auto-production*` | none | in-memory; no restart recovery; auto-approves directions and blueprint | Low (sequence = documentation) | 1 caller / 1 test | **RETAIN** (mode-aware change in `04`) |
| `modelRouting.js` | Text-model routing table + call-cost estimates | — | — | Gemini tiers | unused agents listed | Low | 4 callers | **RETAIN** |
| `pipelineSettings.js` | Per-project style, voices, cast origin, budget, spend | — | `/pipeline`, `/settings`; `production_settings`, `production_spend` | none | prices are estimates; text exempt | Low–Medium (style/aspect/voices as hints) | 12 callers | **RETAIN** (add `production_mode` here) |
| `pipelineRoutes.js` | Express-mode API hub (~40 routes) | — | `/api/production/:id/*` | multer | very broad; admin-only; no export route today | Natural home for new routes | 1 caller / 4 tests | **EXTEND** |
| `studio.js` | Image/Video/Audio studio read models | — | `/studio/*` | none | rebuilds manifest per call | Medium (canonical-approved-per-slot) | 1 caller / 3 tests | **RETAIN** |
| `productionSchema.js` | Ordered schema bootstrap | — | — | none | no migrations; failures non-fatal | n/a | 1 caller / ~19 tests | **RETAIN** (new tables register here) |
| `productionSync.js` | Live-action breakdown/AD sheet/schedule sync | `scene_lists` | `/sync-production*` | text AI | different object (`scene_lists`) from AI Movie | Low | 1 caller / 1 test | **NOT_REQUIRED_FOR_CINEFLOW** |
| `mediaStore.js` | Local + Drive backend, dedupe, magic bytes, spool, SHA-256, safe names | file → `production_media_files` | none | Google Drive | extension allow-list; per-project sha dedupe; spool lost on restart | **High** — `sha256`/`bytes` already stored; `resolveSafe`, `safeName` reusable | 1 chokepoint / 16 tests | **RETAIN** (+ project-scoped open helper) |
| `productionMedia.js` | Media routes, Drive OAuth, range streaming | — | `/media/:id`, `/storage/*`, `/drive/*` | Google OAuth/Drive | no project scoping; no signed URLs; single-range | Medium | medium / 2 test files | **EXTEND** (project-scoped + bridge credential path) |
| `timeline.js` | Layout-only timeline derived from approved media | — | `/timeline`; `production_timeline_*` | none | fixed 4 tracks; ms integers; no timecode | Low | high / 3 tests | **RETAIN** (Express) |
| `timelineEdit.js` | Named edit ops, undo/redo | — | `/timeline/edit,undo,redo` | none | 100-step history | not needed | / 1 test | **NOT_REQUIRED_FOR_CINEFLOW** |
| `timelineMath.js` | `audioDurationFallbackMs` (65 ms/char, min 700) | — | — | none | stale header | trivial | — | **RETAIN** |
| `timelineExport.js` | Immutable snapshots, ffmpeg rough cut, edit-package ZIP | snapshot → mp4 + zip | `/timeline/snapshots*` | ffmpeg | no SHA-256 manifest; media renamed `m1…`; adm-zip in memory; hard cuts only | Good *pattern* (freeze + validate) | medium / 1 test | **EXTRACT_SHARED** (package/manifest builder); snapshot freeze stays |
| `assemble.js` | Classic scene export; `findFfmpeg/runFfmpeg/SIZES` | — | `/export*` | ffmpeg | 150 MiB media cap | helpers reusable | / 2 test files | **LEGACY_OPTIONAL** (extract ffmpeg helpers) |
| `audioCues.js` | SFX/music cue planning (no generator) | — | `/audio-cues*` | none | base64 JSON upload ~7 MB | Medium (cue model) | / 2 tests | **RETAIN** |
| `referenceImages.js` | Real logo/brand references | — | `/references*` | text AI for detection | ≤2 per picture | Medium (include in export) | / 1 test | **RETAIN** |
| `propGroups.js` | Combine small props into one sheet (cost saving) | — | `/props/*` | none | Express-only optimisation | list members in export | / 1 test | **LEGACY_OPTIONAL** |
| `castRule.js` | "Indian by default" prompt rule | — | `PUT /assets/:id/origin` | none | product-specific policy in a generic builder | do **not** copy | / 1 test | **RETAIN** (config, not copy) |
| `visualStyles.js` | 9 style presets + custom | — | via `/pipeline`, `/settings` | none | English prompt text | include chosen style in export | / 1 test | **RETAIN** |
| `events.js` | In-process SSE bus | — | `/events` | none | single process; cookie-only auth | consumer-friendly | / indirect | **RETAIN** |
| `jobStore.js` + `writeScenesJobs.js` | Resumable job table + item loop | — | `background_jobs` | none | — | **reusable pattern** for bridge export jobs | / several | **RETAIN** |
| `usageLedger.js` | Token-metered cost ledger, Money Meter | — | `ai_usage_ledger`, `/admin/usage*` | none | estimates only | Low | / — | **RETAIN** |
| `writerAccess.js` / `sessionToken.js` / `securityHeaders.js` | Role gatekeepers; token reading; headers | — | — | none | no machine credential | pattern for a **separate** bridge gate | high | **RETAIN** |
| `convertProject.js` / `projectLinks.js` | Movie↔AI Movie copy + optional screenplay link | — | `/api/projects/convert|link|unlink`, `project_links` | none | no production sync after convert | adapter basis for Movie-family export | / 2 tests | **EXTEND** |

## 2. Frontend modules

| Module | Role | Classification | Note |
|---|---|---|---|
| `App.jsx` | SPA shell, project loading, Adu bar, auth header patch | **RETAIN** | additive "production destination" hook only |
| `ProductionStudio.jsx` | workspace host, `ProjectHeader` (manifest chips, blueprint chip, money bar), shot-division launcher | **EXTEND** | natural destination banner location |
| `Blueprint.jsx` | blueprint overview, validation, estimate, reopen, optimizer tab — **unreachable** | **REPAIR** (make reachable) — keep `PromptCard` | see `12` |
| `ShotOptimization.jsx` | optimizer UI — **unreachable** | **REPAIR** (remount under Blueprint) | `13` Phase 3 |
| `ExportDelivery.jsx` | snapshot, validate, export, classic export | **EXTEND** | place for "Export production package" |
| `ImageStudio.jsx` / `ImageTools.jsx` | images, imports | **RETAIN** (`ImportPictures` could be **EXTEND**ed for CineFlow return) | |
| `VideoAudioStudio.jsx`, `TimelineView.jsx`, `TimelineEditBar.jsx` | video/audio/timeline | **NOT_REQUIRED_FOR_CINEFLOW** (retain for Express) | |
| `PipelinePanels.jsx`, `PipelineStage.jsx` | older shot/asset/export panels; shots tab is still the only shot-division UI | **LEGACY_OPTIONAL** (classic export), shots tab **RETAIN** | |
| `ProductionDossier.jsx`, `StylePicker.jsx`, `DriveCard.jsx`, `MoneyMeter.jsx`, `AiMovieStudio.jsx`, `useLive.js` | dossier, style, Drive, money, story/cinematic, SSE hook | **RETAIN** | |
| `AutoProductionStatus` (inside `App.jsx:7242`) | Adu strip | **RETAIN** (add restart-safe "stale running" control) | |

## 3. Reusable logic worth carrying as **rules in the data contract** (not as shared code)

| Rule | Where it lives | Use in the contract |
|---|---|---|
| Code grammar `SC###`, `SH###`, `D###`, `CHAR/PROP/LOC/OTH/PGRP###`, `REF##`, `GU###`; shot ref `SC001_SH003`; picture file names | `pictureNames.js`, `generations.js` | document as *display codes, project-scoped, not identities* |
| Name normalisation (NFC, lower-case, strip `'s`, non-letters → space, `\p{L}\p{M}\p{N}`), alias matching, min 3 chars | `screenplayAnalysis.js:74-93`, `production.js:104-111` | state exactly, so CineFlow matches speakers to characters the same way (and reports ambiguity) |
| Canonical JSON (sorted keys) + SHA-256 | `production.js:114-127` | adopt for blueprint/snapshot fingerprints |
| Heading parse (INT/EXT, location, time, qualifier) | `screenplayParse.js:40-80` | publish as informational; export parsed fields **and** the raw heading |
| Duration estimate 65 ms/char, min 700 ms; `1 + words/2.5` s per dialogue | `timelineMath.js`, `shots.js:199-207` | export **flagged as estimates** |
| Agent-over-human merge (`effectiveDetails`) | `production.js:236-238` | export `agentDetails`, `humanEdits` and the merged view |
| Veo 4/6/8 s bucketing, 1–30 s shot duration | `generations.js:159`, `planning.js` | export as FilmyBase **capabilities**, not as constraints for CineFlow |

## 4. Share code, or share only the data contract?

**Recommendation: share only the data contract (JSON Schema + OpenAPI + package manifest), no shared code package, no monorepo.**
- **FACT:** the repository has two independent npm projects, no workspace tooling, no schema-validation library, and a 22k-line server module — a shared code package would force build and release coordination between two applications that must stay independently deployable (FilmyBase on Render/Vercel; CineFlow on a Mac). `CLAUDE.md` asks that the stack not be changed without discussion.
- **Rationale:** the pieces CineFlow needs from FilmyBase are *rules and shapes* (identity, fingerprints, name matching, manifest layout), which a versioned contract carries without importing FilmyBase's database layer. CineFlow will be written in a possibly different stack.
- **Extraction targets inside FilmyBase (internal only):** a small `bridge/` module family (`blueprintSnapshot.js`, `packageBuilder.js`, `bridgeAuth.js`) that *uses* existing modules (`production.js`, `blueprint.js`, `shots.js`, `mediaStore.js`) through their exported functions; the ZIP/manifest builder extracted from `timelineExport.js` so both exports share it.
- **Re-evaluate** a shared validator package only if CineFlow is built in Node and the contract grows beyond ~30 schemas.

## 5. Modification-risk summary
Highest blast radius: `server.js`, `screenplayAnalysis.js`, `shots.js`, `generations.js`, `mediaStore.js`, `blueprint.js` (many callers, tests exist). Lowest: pure helpers (`pictureNames.js`, `timelineMath.js`, `visualStyles.js`). **Rule for implementation:** add new modules and new nullable columns; change behaviour of an existing module only in a named repair phase with its own tests.
