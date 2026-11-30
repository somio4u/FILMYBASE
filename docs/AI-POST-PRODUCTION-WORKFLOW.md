# AI Post-Production Module — How the App Turns a Screenplay into a Final Video

**Purpose of this document:** to give a reviewing module a complete, code-grounded picture of the "AI Movie" production pipeline (screenplay → shots → prompts → pictures, voices, video → timeline → exported video), so it can judge whether the workflow is sound or needs changes.

**How it was made:** each statement below was read from the code (file, function, route or table names are given so it can be checked). It is written by the app's coding assistant, from a read-only code review on 30 Nov 2026. Where something is a judgement, not a fact, it is labelled **OBSERVATION**. Where something was read in code, it is **FACT**.

**Honesty note (important for the reviewer):** the picture, voice and video models were tested only against a local imitation of Google's API (`tests/mockGemini*.js`). They have **not** been verified against the real Google services in this codebase's records. One real-Google check is recorded (a Pro review of 83 shot merges). Prices are estimates, not bills.

---

## 1. The big picture

```
Locked screenplay
   │  (free, no AI)
   ▼
[1] Read into production: scenes SC001…, dialogue lines D001…
   ▼
[2] Asset extraction (AI, light model): characters CHAR001, props PROP001, locations LOC001
   ▼
[3] Cinematic Director (AI, Pro, optional): hero/villain moments, fights, camera ideas — proposals only
   ▼
[4] Shot division (AI or rules)  ── GATE 1: the director approves each scene's shots
   ▼
[5] Prompt library + validation + Blueprint approval + Timeline placeholders (free, automatic)
   ▼
[6] Optional free helpers (descriptions, prop sheets, reference logos, shot optimizer)
   ▼
[7] Reference pictures — characters, props, environments (paid)  ── GATE 2: approve one per asset
   ▼
[8] First-frame picture ("keyframe") for every shot (paid)       ── GATE 3: approve one per shot
   ▼
[9] Voice for every dialogue line (paid)                         ── GATE 4: approve one per line
   ▼
[10] Video take per shot from the approved keyframe (paid)       ── GATE 5: approve one take per shot
   ▼
[11] Sound effects / music: attached files only (no generator)
   ▼
[12] Timeline (edit) → [13] Snapshot → ffmpeg render → rough-cut.mp4 + edit package (zip)
```

Key design principles seen in the code:
- **Nothing paid starts by itself.** Every picture, voice and video is made only when a person presses a button. The "Auto Production" assistant (Adu) only does the free preparation.
- **The director approves at five gates.** Only one approved result per target at a time (database-enforced).
- **Nothing is ever deleted.** Re-making keeps older versions; changed inputs mark outputs "stale" or "outdated" instead.
- **A money limit** stops paid generation per project (default $5).

---

## 2. The pipeline, step by step

**Step 1 — Lock the screenplay and read it into production (free, no AI).**
Trigger: route `/api/ai-movie/stages/:stage/approve` (server.js). For the "screenplay" stage it calls `onScreenplayApproved` (blueprint.js), which runs `analyzeScreenplay` (screenplayAnalysis.js), then `registerScreenplayVersion` and `ensureDraftBlueprint`, and starts Auto Production phase "prepare". Uploaded/imported screenplays (screenplay-only projects) start the same phase at creation.
Output: scenes with codes SC001…; dialogue lines D001…; links from scenes to assets.
Tables: `production_scenes`, `production_scene_elements` (action / dialogue / shot_hint / transition / note, speaker, parenthetical, text_en, text_hi), `production_scene_assets`, `production_screenplay_versions` (fingerprint), `production_blueprints`.
Gate: none.

**Step 2 — Asset extraction (the "silent agent").**
`generateAiMovieAssetExtraction` (server.js) → `ai_movie_projects.assets`; production.js copies them into `production_assets` (kinds character / prop / location / other; codes CHAR001, PROP001, LOC001, OTH001). Each asset keeps `agent_details` and `human_edits` — human edits always win and are never overwritten. Raw snapshots go to `production_agent_imports` (hash-deduplicated); missing information becomes a `production_issues` row, never invented.
Model: hard-coded `gemini-3.5-flash-lite`. Text AI — not limited by the money limit.

**Step 3 — Cinematic Spectacle Director (optional, AI Movie projects only).**
`spectacleDirector.js`, agent id `ai-cinematic-spectacle-director`, runs on Gemini Pro in every quality mode. Items stored in `ai_movie_cinematic_items`. Proposals only (see §3). In Auto Production, pending non-stale directions are auto-approved and sent to production.

**Step 4 — Shot division ("Create shot division from screenplay").**
The director presses a button in the Storyboard Designer → `/api/ai-movie/projects/:id/storyboard/create-shots` → `/api/production/:id/scenes/:sceneId/divide` → `divideScene` (shots.js). Modes: auto (script shot notes first, else AI, else rule-based `shotsFromRules`), script, ai, rules.
A "shot" is one continuous camera view (codes SH001…, never renumbered). Each records framing, camera angle/move, description, duration (1–30 s), and which dialogue lines it covers. The prompt tells the AI that every shot costs money and must justify itself (target ≈ 6.5 s per shot).
Models: beats-based AI Movie projects route through `modelRouting.js` (agent `shot-cutter` / `shot-cutter-complex`: Flash in Economy/Professional, Pro in Maximum; complex action scenes use Pro in Professional and Maximum). Other projects use `gemini-3.5-flash`. A money-limit error (HTTP 402) is never swallowed into the rule-based fallback.
Tables: `production_shots`, `production_shot_assets`, `production_shot_dialogue`.
**GATE 1:** the director edits (add / delete / split / merge / edit) and approves each scene (`approveShots` → `shot_status='approved'`). Auto Production never approves. Editing a structural field reopens that scene's approval. After the last scene is approved, Auto Production starts phase "finish".

**Step 5 — Prompt planning, validation, Blueprint approval (free, automatic).**
`runFinish` (autoProduction.js) → `/blueprint/prompts/plan` → `/blueprint/validate` → `/blueprint/approve` (planning.js). Approval builds the Timeline placeholders at once. Stops with `needs_attention` if validation has errors. No human approval here — the system approves the Blueprint itself.

**Step 6 — Optional free helpers (Image Studio).**
- Auto-link shots to assets (rule-based).
- "Write full description from screenplay" (`frameDescriptions.js`, gemini-3.5-flash): one full first-frame paragraph per shot + a people count. The picture prompt prefers this text.
- Props sheets: small props combined into one picture (`propGroups.js`, default 6 per picture, max 9).
- Real logos/brands: `production_reference_images` (AI suggests at most 12 needs).
- Image-commands PDF (`promptsPdf.js`); pictures made outside the app are re-imported by file name (e.g. `CHAR001_Rohan`, `SC001_SH003`; `pictureNames.js`, `pictureImport.js`).
- Shot Optimizer (`shotOptimizer.js`, `shotPlans.js`) — see §3 (and risks).

**Step 7 — Reference pictures (paid): characters, props, environments.**
`generateReference` (generations.js) via `POST /api/production/:id/generate`. Model: `gemini-2.5-flash-image` ("Nano Banana"), always 16:9 for sheets. Estimated $0.04 each. Stored as versions in `production_generations` + `production_media_files`.
**GATE 2:** approve one version per asset (unique index `production_generations_one_approved`).

**Step 8 — Shot first frames ("keyframes", paid).**
`generateKeyframe`. Requires the scene's shot division approved. Every character, location and prop linked to the shot must have an approved reference, or the call is refused (`checkKeyframeReady`; override `allowMissing=true`). At most 5 pictures are attached (approved sheets first: characters, locations, props, brand references); the provider takes at most 4 references — extras are named in words only. Aspect ratio = project setting (16:9, 9:16, 1:1, 4:3, 3:4). ≈ $0.04.
**GATE 3:** approve one keyframe per shot. A keyframe made from a since-replaced reference is flagged "outdated".

**Step 9 — Dialogue voices (paid).**
`generateVoice`: one text-to-speech call per line, model `gemini-2.5-flash-preview-tts`, a fixed list of 10 prebuilt voices. Voice per speaker from `production_settings.voices`, else assigned round-robin by the speaker's position in the alphabetical list. Text = `text_en` or `text_hi`, with the parenthetical as "Say tired: …". Output wav (24 kHz). ≈ $0.02 per 1,000 characters.
**GATE 4:** approve one voice per line.

**Step 10 — Video takes (paid, only by button).**
`generateTake`, only from the shot's approved keyframe (used as the start image). Model `veo-3.1-fast-generate-preview` (`predictLongRunning`). Duration is rounded to 4, 6 or 8 s (a longer shot is clamped to 8 s). Polls every 10 s, 12-minute timeout. ≈ $0.15 per second (≤ $1.20 per 8 s take). Several takes per shot are kept.
**GATE 5:** approve one take per shot ("chosen take"); the timeline can override the take per clip. A combined multi-shot "generation unit" can produce one video for a lead shot (off for multi-cut unless `VEO_MULTI_CUT=1`).

**Step 11 — Sound effects and music (manual only).**
`audioCues.js`, table `production_audio_cues`. **There is no generator.** The user attaches a .wav/.mp3/.m4a/.ogg file (≈ 7 MB) and approves it.

**Step 12 — Timeline (free; exists from Blueprint approval).**
`timeline.js`: tracks V1 Video, A1 Dialogue, A2 Sound effects, A3 Music. Clips store layout only; media is derived on every read from approved generations, so approving media fills the slot automatically.

**Step 13 — Snapshot and export.** See §6.

---

## 3. Every agent / maker / director involved

| Role | Where | Model / kind | What it does | Limits |
|---|---|---|---|---|
| Story & screenplay writers (Story Brain, judges, scene writers) | upstream | Gemini Pro / Flash | Produce the locked screenplay that feeds the pipeline | Outside this pipeline |
| **Silent asset-extraction agent** | `generateAiMovieAssetExtraction` (server.js) | `gemini-3.5-flash-lite` (hard-coded) | Lists characters, props, environments, other assets | Never overwrites human edits; missing info → issue, not invention. OBSERVATION: `modelRouting.js` lists "silent-agent" as Flash, but this code does not use the table |
| **Cinematic Spectacle Director** | `spectacleDirector.js`, `ai-cinematic-spectacle-director` | Gemini Pro in every mode | Proposals: `story_rec` (ideas for the Story Bible), `screenplay_change` (enhanced scene, applied only if the user approves), `cinematic_direction` (hero/villain moments, fights, camera, shot plan, new assets, continuity) | Never overwrites. After screenplay approval only gives directions, unless `allowScreenplayChanges=true`. Each item stores a scene hash; if the scene changes it is STALE and never sent to production |
| **Shot Cutter** | `shots.js` + `createShotCutterHook` | Flash / Pro by quality mode; `gemini-3.5-flash` outside beats projects | Divides each scene into shots; adds approved cinematic directions to its prompt | Fallbacks (non-AI): `shotsFromScriptNotes`, `shotsFromRules` |
| **Text Storyboard writer** | `shots.js generateStoryboard` | `gemini-3.5-flash` | A short written description per shot | FACT: no longer gates pictures. `storyboard-writer`/`voice-writer` routes in `modelRouting.js` are unused |
| **Frame Description writer** | `frameDescriptions.js` | `gemini-3.5-flash` | One complete first-frame paragraph per shot, people count, characters/props/environment | Writes only `frame_description` / `frame_people`; shot text and approval untouched |
| **Shot Optimizer** ("AI Shot Optimization and Cost Intelligence Engine") | `shotOptimizer.js`, `shotPlans.js` | Rules engine; Pro (`shot-cutter-complex`) can only *reject* merges | Proposes merging neighbouring shots to save cost | Never crosses scenes, change of place, signature or locked shots; >3 dialogue lines or >2 speakers blocks a merge; refuses shots that already have generated media; needs the Blueprint reopened; never starts paid work; baseline kept (`restorePlan`) |
| **Reference-image detector** | `referenceImages.js` | Text AI | Lists real brands/logos needing a real reference picture | At most 12 items |
| **Picture Maker** | `providers.js` | `gemini-2.5-flash-image` | Reference sheets and keyframes | ≤ 4 reference pictures |
| **Voice Maker** | `providers.js` | `gemini-2.5-flash-preview-tts` | One wav per line | 10 fixed voices |
| **Video Maker** | `providers.js` | `veo-3.1-fast-generate-preview` | 4/6/8 s clip from one first frame | Veo's own audio is dropped |
| **Auto Production orchestrator "Adu"** | `autoProduction.js` | Not an AI model; calls the app's own routes | Free preparation only (see §7) | Never divides shots, never approves them, never generates media |
| **Assembler** | `assemble.js`, `timelineExport.js` | ffmpeg (not AI) | Renders the final cut | — |
| Cast Rule | `castRule.js` | Rule text | Default: every character/extra is "Indian" unless the asset or `castOrigin` says otherwise | — |

**Not found in the code (FACT):** continuity-checker agent, voice-casting agent, lip-sync, music generator, sound-effect generator. `PRODUCTION_BLUEPRINT.md` is a plan that lists a Bible agent, Scene Breakdown, Shot List, Prompt agent, Continuity checker and Voice casting agent; only simplified forms of the Shot List and Prompt agents exist. The `agents/` folder named in the project instructions does not exist in the repository, and the "Hero Agent" is recorded as deferred.

---

## 4. How the generation commands (prompts) are created

**Prompt library** — table `production_prompts` (`prompts.js`). Purposes: `model_sheet`, `first_frame`, `video`, `audio`. Each row: version, status (current/superseded), text, params, `source_hash`, `edited`. One current prompt per target (unique index `production_prompts_one_current`). Every generated file records its `prompt_id`.

**Prompt builders** (pure functions in `generations.js`, reused by the generators so the pre-planned prompt equals what is sent):
- `assetPrompt`: character sheet (frontal face, profile, three-quarter, full body front/side/back, a row of expressions); environment sheet; prop sheet; combined props grid.
- `keyframePrompt`: camera, frame text, Indian-cast rule; names the only people allowed in the frame; gives an exact head count from `frame_people`; "build the frame ONLY from the attached sheets"; forbids text/logos/watermarks (`NO_TEXT`); "draw ONLY the single requested frame, never a sheet".
- `videoPrompt`: starts exactly from the given picture; camera move or "camera is steady"; "No speech, no subtitles, no on-screen text"; "Target length: about N seconds".
- `speechText`: the line plus a "Say <parenthetical>:" prefix.

**Style, ratio, voices:** `look.text` = the project's visual style (`visualStyles.js`: realistic (default), cinematic, cartoon, anime, animation3d, comic, painting, indian_art, noir, or custom text), written as "VISUAL STYLE (follow it strictly)". Aspect ratio and voices come from `production_settings`.

**Consistency across shots:** keyframes attach the approved sheets of every linked character, place and prop (up to 5 pictures; the provider uses 4). Real logos/brands attach as reference images with a "copy faithfully" sentence. Extra characters/props beyond the limit are described in words only (OBSERVATION: crowded scenes will draw some elements "from words only").

**Stale detection:** "stale" is computed, never stored. A prompt carries a hash of its inputs (`sourceHash`); if shot text, framing, camera, names, style, cast rule, brand references or aspect ratio change, it is stale. `ensurePrompt` outcomes: created / unchanged / updated (new version, old kept) / kept_edited (a person-edited prompt is never replaced). Other flags: keyframe "outdated" (references changed), video flagged if its source frame changed, Blueprint staleness (`screenplay_changed`, `shots_changed`, `prompts_stale`), cinematic items stale by scene hash. "Keep my pictures" (`acceptCurrentPictures`) refreshes prompts and ties existing pictures to them, free, touching no picture.

**Blueprint validation (`validateBlueprint`).**
- *Errors that block approval:* no_scenes; no_shots; screenplay_changed; scene_without_shots; shots_not_approved; duplicate_ids; bad_duration (outside 1–30 s); empty_shot; missing prompts for any purpose; stale_prompts.
- *Warnings only:* dialogue_not_in_shot; unused_assets; shots_without_environment; short_runtime (< 50 % of the screenplay estimate); dense_shot_plan; over_budget.

**Blueprint approval (`approveBlueprint`):** requires validation ok; sets status approved; stores validation + cost estimate + a shot fingerprint; builds timeline placeholders. **FACT: it does not gate the generate routes.** `reopenBlueprint` makes a new draft; prompts, media and the timeline are kept; outputs show stale.

---

## 5. Image, video and audio handling

**Images.** Every result is a `production_generations` version with review pending/approved/rejected. A picture imported from outside counts as a normal version (provider "imported", cost 0, can be auto-approved). Files go through `mediaStore.putMedia`, deduplicated per project by sha256. Allowed types: png, jpg, webp, gif, mp4, webm, mov, mp3, wav, m4a, ogg, zip, json, txt, html, pdf (extension checked against magic bytes, max 2 GB).

**Video.** Takes are `production_generations` kind `video` with `params.seconds` and `params.fromGeneration`. Duration comes from the requested seconds, not a measured file duration. Provider limit 4/6/8 s per request.

**Audio.** Per dialogue line, one version history; measured wav duration stored in `duration_ms`. The Audio Studio shows `timing.fits` and a lip-sync warning for close-ups ("not lip-synced"). SFX/music come only from attached files.

**Storage.** `mediaStore.js`: Google Drive (default when `RENDER` is set) or a local folder. Folders: 01 Characters, 02 Props, 03 Environments, 04 Shot images, 05 Audio, 06 Video, 07 Exports, 08 Designer uploads. If a Drive upload fails, the file waits in a local spool (`pending_upload`); a 2-minute timer retries up to 8 times, then marks it failed. No provider URL is stored; the browser reads media only through `/api/production/media/:id` behind login.

---

## 6. Timeline, assembly and export

**Placement.** Shot clips start at cumulative planned durations. Dialogue clips start at their shot's start plus the *planned* length of preceding lines — estimated at 65 ms per character, minimum 700 ms (`audioDurationFallbackMs`). SFX/music sit at shot start + `offset_ms`. A shot with no media is a "planned" placeholder.

**Editing** (`timelineEdit.js`, `POST /timeline/edit`): trim, slip, split, reorder, move, take, delete, track mute/solo. Trim must say ripple true/false; non-ripple trim into the next clip is refused. Shots move only by reorder (V1 repacks without gaps; dialogue/effects move with their shot). Delete works only on sfx/music; split only on shots; minimum clip 300 ms. Undo/redo 100 steps; history cleared when the Blueprint is re-approved or cues change. Re-approving a Blueprint keeps human-edited clips and marks clips of removed shots orphaned.

**Snapshot** (`saveSnapshot`, table `production_timeline_snapshots`, immutable via trigger): a frozen layout including which media file each clip plays. Errors: no_shots, overlap on the picture track, file_unavailable, placeholders (only if the user chose "refuse"). Warnings: placeholders rendered as grey cards, unapproved media, source_too_short (last frame held), muted tracks, audio past the end.

**Render** (`createSnapshotExporter`, `timelineExport.js`; ffmpeg from `FFMPEG_PATH`, else `ffmpeg-static`, else PATH):
- Picture: each shot scaled/padded to project size (16:9 = 1280×720), 24 fps, libx264 veryfast crf 23, no audio. Gaps black; missing media = dark-grey card for the planned length; video clips trimmed and the last frame held (`tpad`); stills looped; parts joined with the concat demuxer — **hard cuts only**.
- Audio: each audible clip trimmed (`atrim`) to its clip duration and delayed (`adelay`), mixed with `amix` (normalize=0), AAC 44.1 kHz stereo.
- Output: `rough-cut.mp4` (faststart), duration checked against the timeline (700 ms tolerance), saved as `timeline-v{n}.mp4` under "07 Exports/Rough cuts". Also a zip "edit package" (media, `timeline.csv`, `timeline.json`, README). If ffmpeg is missing, only the edit package is made.
- An older "classic" scene-by-scene export (`assemble.js`) remains under "Classic export": per-clip render, voices concatenated with 0.3 s gaps, clip extended to voice length, shots without media skipped and listed; no SFX/music; media left out of the package if > 150 MB.

**FACT:** Veo's own audio is always dropped; the soundtrack is only TTS voices, attached cues, or silence.
**Automatic:** placeholders, media filling, validation, render. **Manual:** all review/approval, take choice, trims, cue files, saving a snapshot, choosing "approved only" vs placeholders.

---

## 7. Auto Production ("Adu", `autoProduction.js`)

**FACT: there is no one-button "make the film".** The file header: Adu never divides the screenplay into shots by himself and never approves the shot division; it calls no picture/voice/video generation.

Phases:
1. **prepare** (starts when the screenplay is locked): sync the Blueprint; then waits — next step "create_shots".
2. **shots** (when the director presses "Create shot division"): sync; extract assets; Cinematic Director analysis; auto-approve pending non-stale directions; send to production; divide every scene (mode auto); waits — next "approve_shots".
3. **finish** (starts by itself when the last scene's shots are approved): plan prompts → validate → approve Blueprint → "production plan is ready and the Timeline is created".

Human steps: press the shot-division button; edit/approve shots; all paid generation and approval in the Image/Video/Audio Studios; timeline edits; snapshot; export.
Stop conditions: a money-limit error ends the phase with `needs_attention`; the user can Cancel (`POST /auto-production/cancel`, in-memory set); resume = `POST /auto-production` ("Run again", force=true). State is saved in `ai_movie_projects.auto_production_job`. After a server restart the in-memory run is gone; no automatic resume.

---

## 8. Cost and safety controls

- **Money limit:** `production_settings.budget_limit_usd`, default $5 (`PRODUCTION_DEFAULT_BUDGET_USD`). Applies only to images, video and audio. Text/writing is never refused (`NOT_LIMITED_KINDS=["text"]`) but is recorded.
- **Guard:** `start()` calls `assertWithinBudget(estimate + estimate of all still-running jobs)`; if exceeded → HTTP 402 `over_budget`; the batch stops at that point (up to 100 targets per request).
- **Price table** (env-overridable): image $0.04; voice $0.02 per 1,000 characters; video $0.15 per second. Estimates only.
- **Ledger:** `recordSpend` writes `production_spend` only when a job succeeds (a failed job is not recorded — see risks); `mirrorSpend` copies to `ai_usage_ledger` for the Money Meter, where text calls are recorded from real token counts.
- **Concurrency:** one job at a time (`PIPELINE_CONCURRENCY`, default 1; an in-memory queue, lost on restart). Unique index `production_generations_one_running`: one running job per target.
- **Rate limits (429):** text calls retry up to 5 times with exponential backoff, the server's own retry delay and jitter, then fall back through a model chain (`overloadFallback.js`; off with `MODEL_429_FALLBACK=off`). **FACT: picture, voice and video calls have no 429 retry** — they return a plain "usage limit was reached, wait a little" message.
- **Retired/missing models:** text swaps a retired model for its replacement once (`modelFallback.js`); pictures/voices/video list the key's models and pick the best replacement, possibly trying a newer one first (plain API keys only; off with `MODEL_AUTO_UPGRADE=off` / `MODEL_AUTO_REPLACE=off`).
- **Failures:** any exception → status `failed` with a message ≤ 800 chars; a server restart marks running rows failed (`failStaleGenerations`, `failStaleExports`); the user presses "Make again". Video timeout 12 min.
- **Progress visibility:** Auto Production writes label/step/detail on the project row and the UI polls every 5 s; `events.js` is a server-sent-events bus (`/api/production/:id/events`) for live refresh.
- **Stale/reopen rules:** see §4 — nothing is deleted.

---

## 9. Main data model

- `ai_movie_projects`: assets, `auto_production_job`, `cinematic_job`, `screenplay_only`.
- `production_assets` (project_id, kind, code, name, aliases, `agent_details`, `human_edits`, grouped_into, review_status, revision), `production_agent_imports`, `production_issues`.
- `production_scenes` (code, heading, content_hash, in_latest, order_index), `production_scene_elements` (kind, code D001, speaker, parenthetical, text_en, text_hi), `production_scene_assets`.
- `production_shots` (scene_id, code, order_index, framing, camera_angle, camera_move, description, duration_sec, storyboard_text, shot_status, frame_description, frame_people, is_signature, continuous_with_prev, beats, merged_from, revision) + `production_shot_assets`, `production_shot_dialogue`.
- `production_prompts` (purpose, asset_id/shot_id/element_id, version, status, text, params, source_hash, edited).
- `production_generations` (kind, targets, version, status running/ready/failed, review, prompt, prompt_id, params, media_id, provider, model, cost_usd, duration_ms, error); `production_media_files` (role, backend, storage_key, mime, bytes, sha256, status, spool_path, subfolder).
- `production_blueprints`, `production_screenplay_versions`, `production_shot_plans`, `production_generation_units`.
- `production_settings` (style, aspect, budget, voices, cast_origin, ref_suggestions), `production_spend`, `production_reference_images`, `ai_usage_ledger`.
- `production_timelines`, `production_timeline_tracks`, `production_timeline_clips` (kind shot/dialogue/sfx/music, start_ms, duration_ms, planned_duration_ms, source_in_ms, media_generation_id, edited, orphaned), `production_timeline_edits`, `production_timeline_snapshots` (immutable), `production_exports`.
- `production_audio_cues`, `ai_movie_cinematic_items`, `background_jobs`, `production_audit_events`.

---

## 10. Gaps and risks (for the reviewer to weigh)

**FACT**
1. Picture/voice/video models, Vertex video, multi-shot units, multi-cut video, real-Drive behaviour in the studios and the Veo request shapes are **not verified against real Google**; prices are provisional.
2. **The Blueprint screen is unreachable in the current UI** (`App.jsx` redirects the `blueprint` view to the Storyboard Designer; the sidebar hides it). The Shot Optimization UI and the Blueprint "reopen" button live on that screen, so they cannot be reached although the backend routes exist. Together with `runFinish` approving the Blueprint automatically and `approvePlan` refusing an approved Blueprint, the optimizer is effectively unusable in the normal flow.
3. Generate routes **never check that the Blueprint is approved** (they check shot approval, approved references/keyframe, and money).
4. Spend is recorded only for successful jobs; a failed Veo call that Google still bills would not appear in the ledger.
5. **Dialogue timing:** clip length is a text estimate (65 ms/char). Export trims each audio clip to its clip length, so an approved voice longer than the estimate is cut off unless trimmed manually; lines in one shot are placed sequentially by the estimate, so a longer voice can overlap the next line. The studio warns only when a voice overflows the *shot*, not its planned slot.
6. No lip-sync; Veo audio dropped; no music or SFX generator; no subtitles; no scene transitions/crossfades (concat only — screenplay transition elements are ignored by the timeline); no colour grade beyond the style prompt.
7. No continuity/consistency-checking agent; consistency relies on up to 5 attached sheets (4 used by the provider).
8. Voice "casting" = 10 prebuilt voices assigned round-robin; no language setting is passed for Hindi/Odia text.
9. Veo clips are only 4/6/8 s from one first frame; a 30 s shot (allowed by validation) is a ≤ 8 s take with the last frame held (`sourceTooShort`).
10. Cinematic directions are auto-approved by Auto Production (the one auto-approval; shot division approval stays with the director).
11. Shot-division AI differs by project type: beats-based AI Movie projects get quality-mode routing (Pro available); screenplay-only projects use `gemini-3.5-flash` only.
12. `modelRouting.js` lists agents (`storyboard-writer`, `voice-writer`, `production-assistant`) that the production code does not use; actual calls use `providers.textJson`.

**OBSERVATION**
13. Concurrency 1 with an in-memory queue makes a whole film slow and serial; a restart loses queued jobs (DB rows are marked failed). Auto Production has no database-backed resume.
14. The text AI is never capped by the money limit by design, so a long Cinematic Director pass is not limited (visible only in the Money Meter).
15. `PROGRESS.md` says the concurrency default is 2; the code default is 1.

---

## 11. Questions worth putting to the reviewing module

1. Is the **five-gate approval model** (references → keyframes → voices → takes → timeline) the right balance between control and speed, or should some gates batch (e.g. approve all keyframes of a scene at once)?
2. Should **one scene's media generation be a single job** with resume (database-backed) instead of per-item button presses and an in-memory queue?
3. How should **audio be designed**: measured voice durations driving the timeline (instead of a 65 ms/char estimate), Veo's native audio, music/SFX generation, lip-sync, language-aware TTS and a real voice-casting step?
4. Is a **continuity checker** (outfit, prop, location, face drift between shots) needed before spending on video?
5. Should **transitions, subtitles and grading** be part of the exported cut?
6. How should the **Shot Optimizer / Blueprint reopen** flow be restored so cost-saving merges happen *before* paid media?
7. Is a **per-project money limit with a text exemption** appropriate, and should failed-but-billed provider calls be recorded?
8. What **provider fallbacks** (429 retry for images/voice/video, alternative video providers) should be added once real-Google behaviour is measured?
