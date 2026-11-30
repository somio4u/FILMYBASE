# 04 — Production Mode Design (Express vs Professional)

> **Director review (Phase 1):** decisions, corrections and terminology are recorded in `18_DIRECTOR_DECISIONS.md`, which wins on any conflict. Contracts remain DRAFT, conditionally approved, not frozen.

**Status:** DRAFT proposal for the director's approval. Nothing here is implemented. Evidence for the "current behaviour" statements is in `00`–`02`.

## 1. Goals and non-goals

- **Goal:** let each project choose *where production happens* — inside FilmyBase (**Mode A, Express**) or in CineFlow (**Mode B, Professional**) — without breaking any existing project, approval, budget or provider function.
- **Non-goals:** removing Gemini/Veo; changing the money limit; replacing existing approval gates; building CineFlow.
- **Backward-compatibility rule:** every existing project is Mode A; no existing route changes behaviour while a project is Mode A.

## 2. Mode A — FilmyBase Express Production (unchanged)

Retains the whole current pipeline (screenplay lock → assets → directions → shot division → blueprint → references/keyframes/voices/video → timeline → export), the Gemini/Vertex/Veo providers, the $5-default media money limit, and all five approval gates. **No claim of real-provider verification is made**: the reference document and `00` record that images, voices and video were exercised only against local mocks.
Known Express defects remain tracked in `02` and repaired in their own phases (they are not part of this mode design).

## 3. Mode B — CineFlow Professional Production

Prepares an approved production blueprint for transfer. **Rules:**
1. **No paid image, audio or video generation may start from FilmyBase** in this mode (enforced server-side, §5.2).
2. **No new CineFlow production asset is uploaded to cloud storage by FilmyBase.** The bridge in v1 has *no media-upload endpoint*; CineFlow keeps everything local. (Existing FilmyBase media — references already generated in Express — can be *read* by CineFlow through the bridge; nothing is pushed.)
3. **No creative decision is auto-approved** (§5).
4. FilmyBase text-AI features (shot-division AI, frame descriptions, directions) stay available **under explicit controls** (§4.3).
5. **Offline export works without CineFlow installed.** The export action exists in both modes; the mode only changes what *else* is enabled.

## 4. Mode selection mechanism

### 4.1 Storage (proposal)
A new nullable-with-default column on the existing per-project settings table (`production_settings`, `B/pipelineSettings.js:24-34`, which already carries `visual_style`, `cast_origin`, `aspect_ratio`, `budget_limit_usd`, `voices`):

| Column | Type | Default | Meaning |
|---|---|---|---|
| `production_mode` | `TEXT NOT NULL DEFAULT 'express'` with `CHECK (production_mode IN ('express','professional'))` | `'express'` | destination of production |
| `professional_text_ai` | `BOOLEAN NOT NULL DEFAULT TRUE` | `true` | allow FilmyBase text AI while in Professional |

Added with `ALTER TABLE … ADD COLUMN IF NOT EXISTS` inside `ensurePipelineSettingsSchema` (registered path already exists in `productionSchema.js`). Existing rows (and projects with no settings row) read as `express`.

### 4.2 API
- `GET /api/production/:id/pipeline` already returns settings → add `productionMode`, `professionalTextAi`, and `handover` (status, §7).
- `PATCH /api/production/:id/settings` accepts `productionMode` (validated against the enum; unknown values → 400) and `professionalTextAi`. A mode change writes a `production_audit_events` row (`production_mode_changed`, actor, from, to). (Today the money-limit change writes no audit event — the new field does, and the money-limit change should be audited at the same time.)

### 4.3 Text-AI controls in Professional mode
With `professional_text_ai = false` the shot-division route is limited to `mode: script | rules` (existing non-AI modes in `shots.js`), frame-description and Cinematic Director AI calls return `409 text_ai_disabled`, and the UI says so. With `true` (default) nothing changes for text work. Text spend remains recorded and **not** limited (existing behaviour).

**Addendum (director review) — per-operation control:** `professional_text_ai` becomes the *default*; the director can additionally allow/deny each operation separately (shot-division AI, frame descriptions, Cinematic Director, asset extraction, language tools, Adu). Proposed storage: `production_settings.ai_operation_controls JSONB DEFAULT '{}'` (additive); absent key = follows the default. Every change is audited.

### 4.4 Switching rules
- **Switching A → B with billable work in flight is refused** (not silently handled): if any `production_generations` row is `running` (or an export is running) the director is shown the count and estimated cost and may *wait*, *let them finish* (mode flips when the last ends) or *cancel with explicit, recorded confirmation*. Nothing is ever cancelled, duplicated or abandoned silently (`18` §3.7).
- Switching A → B is otherwise allowed (confirmation dialog). Nothing is deleted; generated media, approved references and the timeline remain, read-only in Professional.
- Switching B → A is allowed only if no handover is in state `acknowledged` for the *current* snapshot, or after an explicit "Take production back" confirmation (records an audit event and marks the open handover `withdrawn`).
- A project can be exported (offline package) in either mode. Mode B only *disables paid media* and *changes Auto Production's finishing step*.

## 5. Behaviour changes required in Professional mode

### 5.1 Auto Production (`B/autoProduction.js`, orchestration in `server.js:7490-7526`)
| Phase | Express (today) | Professional (proposed) |
|---|---|---|
| `prepare` | sync scenes, versions, draft blueprint | same |
| `shots` | extract assets; Cinematic Director; **auto-approve** pending non-stale directions and send them; cut shots; **stop for the director** | same, **except**: directions are *not* auto-approved (they stay `pending` for the director; the step reports how many wait); cutting respects `professional_text_ai` |
| `finish` | plan prompts → validate → **approve Blueprint (automatic)** → timeline placeholders | **stop before any approval**: run *export-readiness validation* (§6) and report `ready_for_handover` / `needs_attention`. No prompt planning (prompts are Gemini-specific), no timeline placeholders |

`onShotsApproved` (the hook that starts `finish` when the last scene is approved, `server.js:22128-22131`) must read the project's mode.

### 5.2 Server-side gates (new)
When `production_mode = 'professional'` (verified: every paid media path goes through `start()` in `generations.js:262`, reached only from `POST /api/production/:projectId/generate`, `pipelineRoutes.js:323-345`; the guard belongs in `start()` so batch loops and any future caller are covered):
- `POST /api/production/:id/generate` for kinds `character`, `prop`, `environment`, `keyframe`, `audio`, `video` → **`409 professional_mode`** with a plain message ("This project is set to CineFlow Professional Production; pictures, voices and video are made in CineFlow."). Checked in `start()` (`generations.js:262-310`) so every path (including batch and unit routes) is covered.
- `POST /api/production/:id/blueprint/approve` and the timeline sync it triggers → refused (`409 professional_mode`); **handover is its own action** (§7).
- `POST /import-pictures`: allowed (free), but **`autoApprove` is ignored** (imports arrive `pending`).
- Money limit, review routes, audio-cue routes: unchanged.

### 5.3 Auto-approvals to remove or gate (from `02` §4)
| # | Location | Professional-mode treatment |
|---|---|---|
| 1 | `autoProduction.js:94-98` (directions) | skip; directions wait for the director |
| 2 | `autoProduction.js:137` (blueprint) | skip; replaced by handover |
| 3 | `server.js:5767-5779`, `aiMovieWriteAll.js:67-70` (`autoApproved` beats during "write whole screenplay") | beats written this way carry `autoApproved:true`; **the handover precondition requires every beat to be human-approved** (Approve all clears the mark) |
| 4 | `server.js:4031-4048` (Proceed auto-approves covered stages, starts Auto Production) | allowed (it is the director's explicit "Proceed"), but the handover still requires the screenplay stage approved by a person and recorded (§6) |
| 5 | `pipelineRoutes.js:79` (`autoApprove`) | ignored |
| 6 | `draftAgent.js:729-736` (2.5 s self-approval of a revised story) | out of scope for production; flagged for Phase 2 review |
| 7 | `shotPlans.js:229, 262` (plan approval/restore marks scenes approved) | in Professional mode the optimizer is advisory (§6.2) and does **not** set scene approval |
| 8 | `productionSync.js:84, 103` | not part of the AI Movie bridge |

## 6. Handover readiness, quality-preserving optimisation

### 6.1 Export-readiness validation (replaces Express blueprint approval for Mode B)
Reuse the rule set in `planning.js` `validateBlueprint` but **drop the prompt checks** (missing/stale prompts) and **add**: screenplay stage approved by a person (and a recorded approver — see `09`: a new `approved_by/approved_at` on stage approval); no beat still `autoApproved`; at least one scene; scene shot division approved for all scenes **or** an explicit "send unshot scenes" override (CineFlow refines shots anyway — decision D-6); no scene flagged `in_latest=false` that still has shots; every dialogue line has a non-empty speaker; unresolved `production_issues` of severity *error* listed; `cinematic directions pending` count listed as warnings; Odia dialogue present in `ai_movie_screenplay_translations` is attached or flagged (see `06`).
Result shape: `{ ok, errors[], warnings[], counts, missingData[] }` (same style as today's `validateBlueprint`).

### 6.2 Shot Optimizer in Professional mode
- **Advisory only.** CineFlow decides final shot division, so FilmyBase's optimizer is *optional* and its output is exported as `optimisationHistory`/`mergedFrom` provenance, not as a requirement.
- **Never merge solely to cut cost.** Required changes to its presentation (engine rules already protect signature shots, scene boundaries, changes of place, >3 dialogue lines, >2 speakers): in Professional mode the plan **hides the "budget" mode**, defaults to *cinematic*, labels every proposal with a **cinematic-risk note** (what the cut loses: coverage, rhythm, performance beats), shows cost *after* the creative reason, requires **per-group director acceptance**, and records the accepted/rejected decision. Merged shots keep `merged_from` and `beats` so CineFlow can un-merge.
- **Restore** remains available (needs the Blueprint-open state today, `shotPlans.js:249`; in Professional mode "open" means "not handed over", see §7).

## 7. Handover state machine and the action "Send to CineFlow Production"

```
not_ready ──(validation ok + director approval)──▶ ready
ready ──(director presses "Send to CineFlow Production")──▶ exported   [immutable snapshot n created; ZIP downloadable; bridge lists it]
exported ──(CineFlow acknowledges via POST …/production-status)──▶ acknowledged
exported|acknowledged ──(screenplay/blueprint changes)──▶ superseded_by_changes  [new snapshot needed; old kept]
acknowledged ──(director "Take production back")──▶ withdrawn
```
- **Preconditions (from the brief §16):** final screenplay approved; screenplay version registered; screenplay-wide asset extraction run; scenes registered; cinematic directions reviewed (none silently auto-approved); preliminary shot division approved (or override D-6); optional shot optimisation done/declined; **director approval of the preliminary plan** (an explicit button, recorded with user and time); readiness validation ok.
- **"Send" creates an immutable export snapshot** (`09`), it does **not** push anything to CineFlow. CineFlow *pulls* it (REST) or the director downloads the ZIP.
- **The UI shows "transferred" only when CineFlow has acknowledged** (`handover.status = acknowledged`); until then it shows "exported — waiting for CineFlow" with the offline download. Offline use (ZIP only) never reaches `acknowledged`; the director may mark "Imported into CineFlow manually" (a recorded, labelled self-declaration, not an ack).
- CineFlow remains free to refine shots from actual dialogue durations, casting, performance and AI-generation limits; the snapshot is **a plan, not a lock**.

## 8. Backward compatibility checklist
- New columns default to Express; no existing row needs migration.
- Mode A code paths: unchanged byte-for-byte except the new `production_mode` read (cheap).
- `onShotsApproved` / `runFinish` gain a mode branch; default branch = today's behaviour.
- Tests (`14`): the existing Express tests must pass unmodified; new tests cover Professional refusals and `autoApprove` ignoring.

## 9. Open decisions for the director (also in `13`)
D-1 Default mode for **new** projects (recommend: Express, to preserve today's behaviour). D-2 `professional_text_ai` defaults to on (**APPROVED**) — but each AI operation must be individually and explicitly controllable by the director, not governed by one blanket switch (see §4.3 addendum and `18` §3.7). D-3-UI Video/Audio/Image studios stay reachable **read-only** in Professional mode where appropriate (**APPROVED**; renamed from a second "D-3" to remove a duplicate identifier). D-6 Scenes without complete preliminary shot division may be handed over **only through an explicit director-approved override with a recorded reason (who, when, why, scenes)** (**APPROVED**).
