# 05 — Production Bridge Architecture

> **Director review (Phase 1):** decisions, corrections and terminology are recorded in `18_DIRECTOR_DECISIONS.md`, which wins on any conflict. Contracts remain DRAFT, conditionally approved, not frozen.

**Status:** DRAFT proposal. Endpoint names are proposals, not mandatory. Existing conventions were inspected first (`00` §6): `/api/<area>/…`, kebab-case, integer ids, `{error}` bodies, session auth, no versioning/pagination/idempotency. The bridge adds those **only under its own prefix** so nothing existing changes.

## 1. Principles (from the brief)
1. **CineFlow initiates every connection.** FilmyBase never calls CineFlow and never needs an inbound path to the director's Mac.
2. **No direct database access** for CineFlow; no shared tables.
3. **Two transports, one schema:** authenticated REST **and** an offline ZIP. Both carry the same *production blueprint snapshot* (`06`).
4. **Immutable snapshots + explicit adoption** instead of live bidirectional sync. FilmyBase publishes numbered snapshots; CineFlow *adopts* a revision when the director chooses. FilmyBase never edits CineFlow data; CineFlow never writes FilmyBase narrative data.
5. **Only what exists** is exported; absent data is `null`/omitted and listed in `missingData` (no fabrication).
6. **Read-only by default;** one narrowly scoped write (production status).
7. **FilmyBase is authoritative** for story bible, narrative characters, screenplay, original dialogue text, narrative scene identity, screenplay versions, preliminary shots, cinematic-direction proposals. **CineFlow is authoritative** for casting, lookbooks, costume/makeup variants, environment variants, dialogue audio, final shot division, keyframes, chroma footage, generation prompts/media, final approvals, local storage, costs and timeline.

## 2. Components

```
FilmyBase (Render)                                         CineFlow (director's Mac, SSD)
┌───────────────────────────────┐   HTTPS, bearer token    ┌─────────────────────────┐
│ bridge router /api/bridge/v1  │◀─────────────────────────│ Bridge client           │
│  ├ auth gate (own tokens)     │   GET snapshot/assets    │  ├ snapshot importer    │
│  ├ snapshot service           │──────────────────────────▶  ├ revision inspector   │
│  ├ package builder (ZIP)      │   POST production-status │  └ status reporter      │
│  ├ media reader (scoped)      │◀─────────────────────────│                         │
│  └ audit log                  │                          └─────────────────────────┘
│ existing app (unchanged)      │        or offline:  FILMYBASE_<code>_BLUEPRINT_V###.zip (download → copy)
└───────────────────────────────┘
```
New FilmyBase pieces (all additive): `B/bridge/` modules — `bridgeAuth.js` (token gate, **separate** from the session system), `blueprintSnapshot.js` (builds the snapshot from existing read functions), `packageBuilder.js` (ZIP + manifest; shared with the future refactor of `timelineExport.js`), `bridgeRoutes.js` (router mounted under `/api/bridge/v1`, registered in `server.js` next to the other `register*Routes` calls at `:22069-22140`), `bridgeAudit.js`. Director-facing (session-authenticated, admin) routes for creating/revoking credentials and exporting live under `/api/production/:projectId/handover*` and `/api/admin/bridge/*` (`12`).

## 3. Identity of a project across the bridge
- **FACT:** the pipeline is keyed on `ai_movie_projects.id` (SERIAL); production rows key on it. **Movie-family (`concepts`) projects have no production rows.**
- **Proposal:** the bridge's `projectId` is the **AI Movie project id**, accompanied by an immutable `projectUid` (UUID, new — see `09`) and a human `projectCode` (e.g. `KRL`) so an id reused after a database restore cannot be confused. Movie-family projects are exposed **after** the director brings them across with the existing "Make an AI Movie project from this" (`convertProject.js`, optional link), then handing over the AI Movie copy (decision D-3). A direct Movie-family adapter is out of scope for v1.

## 4. Endpoints (proposed; full schemas in `07`)

| Method | Path | Scope | Purpose |
|---|---|---|---|
| GET | `/api/bridge/v1/health` | none | liveness, bridge version, server time (no project data) |
| GET | `/api/bridge/v1/capabilities` | any valid token | supported `schemaVersions`, features, limits, media types, provider-facts disclaimer, what the token may do |
| GET | `/api/bridge/v1/projects` | `blueprint:read` | projects **this integration is granted** (cursor-paginated) with latest snapshot summary |
| GET | `/api/bridge/v1/projects/{projectId}/blueprint` | `blueprint:read` | **complete, consistent snapshot** (§6); `?revision=n` for an older one; ETag = snapshot SHA-256 |
| GET | `/api/bridge/v1/projects/{projectId}/assets` | `blueprint:read` | characters/props/environments/other, with reference files list |
| GET | `/api/bridge/v1/projects/{projectId}/scenes` | `blueprint:read` | scenes + dialogue (from the same snapshot); `?fields=` / cursor for very large projects |
| GET | `/api/bridge/v1/projects/{projectId}/revisions` | `blueprint:read` | list of published snapshots with change summary vs previous |
| GET | `/api/bridge/v1/projects/{projectId}/revisions/{revision}/diff?against={n}` | `blueprint:read` | entity-level diff (`11`) |
| GET | `/api/bridge/v1/projects/{projectId}/export` | `blueprint:read` | the offline ZIP package of a snapshot (`?revision=`, `?media=none|references`) streamed |
| GET | `/api/bridge/v1/projects/{projectId}/media/{mediaId}` | `blueprint:read` | one reference file, **project-scoped**, range-capable |
| POST | `/api/bridge/v1/projects/{projectId}/production-status` | `status:write` | CineFlow reports acknowledged / imported / progress (metadata only) |

The brief's nine proposed endpoints are all present; additions are `revisions/{n}/diff` and `media/{mediaId}` (required for secure private-media retrieval).

## 5. Cross-cutting rules

**Versioning.** URL major (`/v1`), plus a `schemaVersion` inside every snapshot (semver, e.g. `1.0.0-draft`). Rules: additive changes = minor; breaking = new major prefix. Client sends `X-Bridge-Client: CineFlow/<ver>` and `Accept-Schema: 1`; server answers `X-Bridge-Version` and `X-Schema-Version`. Unknown future `schemaVersion` → CineFlow must refuse politely and show "update CineFlow".

**Authentication/authorisation.** Scoped, revocable, hashed-at-rest integration tokens (`10`). Project allow-list per token. Read-only by default.

**Errors.** Keep FilmyBase's `{ "error": "<plain English>" }` and add machine fields: `{ "error": "...", "code": "snapshot_not_found", "requestId": "…", "details": {…} }` with standard statuses: 400 invalid, 401 missing/invalid token, 403 scope/project not granted, 404 unknown or **not visible to this token** (identical response for "does not exist" and "not yours", to avoid leaking project existence), 409 conflict (revision mismatch, handover state), 410 revoked/withdrawn snapshot, 412 precondition failed, 413 too large (`?media=none` suggested), 422 semantically invalid status, 429 rate limited with `Retry-After`, 5xx server.

**Idempotency.**
- *Snapshots are naturally idempotent:* publishing the same content (same canonical SHA-256) returns the existing `exportId`/revision rather than creating a duplicate (`11` §3).
- `POST production-status` requires an `Idempotency-Key` header (UUID) **and** carries `reportId`; the server stores `(integration, reportId)` and replays the original response for a repeat.
- All `GET`s are safe to retry; `ETag` / `If-None-Match` give cheap "no change".

**Pagination.** Cursor pagination (`?limit=…&cursor=…`) on `projects`, `revisions`, and optionally `scenes`; the main `blueprint` snapshot is **not** paginated (the brief asks for a complete, consistent snapshot); size is bounded by metadata-only mode and gzip.

**Media retrieval.** Reference files are listed in the snapshot with `mediaId`, `sha256`, `bytes`, `mime`, `role`, and a *relative* `href`. CineFlow fetches them from `/media/{mediaId}` with its token. The route checks **both project membership and snapshot membership** (the media id must be referenced by a published snapshot of that project that this token may read — a project media file never included in a snapshot is not retrievable), in the query itself (`WHERE id=$1 AND project_id=$2` plus a snapshot-reference check) — unlike the existing `/api/production/media/:id` which is project-agnostic (`productionMedia.js:277`). Range requests supported (reuse `serveMedia`'s range logic); `Content-Disposition` and `nosniff` as today; `Cache-Control: private`. No Drive URL is ever returned. Downloads are verified by `sha256`.

**Rate limiting / abuse.** New per-token limiter on the bridge only (none exists today), e.g. 60 requests/min/token default, bursts allowed, `429 + Retry-After`; `export` limited to a few per hour per project (ZIPs are expensive).

**Observability.** Every bridge call writes an **integration audit event** (`10`): integration id, token prefix (never the token), project, route, status, bytes, duration, client version, IP. The Director sees them in the UI (`12`).

**Clock and ids.** All timestamps ISO-8601 UTC. `exportId` is a UUID v4; `revision` is a per-project monotonic integer.

## 6. The snapshot ("production blueprint")
- Built by **reading, never writing** existing tables (`production_scenes`, `production_scene_elements`, `production_assets`, `production_shots` and links, `ai_movie_cinematic_items` (approved, non-stale), `production_generations` + `production_media_files` (approved references), `production_reference_images`, `production_settings`, `production_screenplay_versions`, `production_blueprints`, `ai_movie_projects.story_bible / backfill.characterArc / ai_movie_screenplay_translations`).
- Taken inside **one read transaction** (`REPEATABLE READ`) so scenes, shots and assets are mutually consistent.
- Stored **immutably** (`production_export_snapshots`, trigger like `forbid_snapshot_change`, `09`) with `canonicalSha256` computed over canonical JSON (sorted keys, volatile fields such as `exportedAt` excluded from the hash).
- **FACT today:** `buildShotManifest` (`blueprint.js`) is a live read model, not a snapshot; `production_blueprints` stores only fingerprints and validation; there is **no combined blueprint fingerprint**. The bridge therefore **defines** `blueprintFingerprint` (SHA-256 of the canonical snapshot content, with its algorithm named in the file) rather than reusing an existing value.

## 7. Offline ZIP
Same snapshot, packaged as `FILMYBASE_<projectCode>_BLUEPRINT_V<revision 3-digit>.zip` (`08`): `manifest.json` (identity, schema version, fingerprints, file list with sizes and SHA-256, missing optional files), the JSON parts, `screenplay.md`, `README.md`, `references/` (actual selected files only; inaccessible items are listed as missing, never faked). Metadata-only mode for large projects. **Package builder constraints (FACT-driven):** `adm-zip` holds whole files in RAM and the stored-file cap (2 GiB) exceeds Buffer limits → the builder must **stream**. **D-9 (APPROVED IN PRINCIPLE):** prefer a maintained streaming-ZIP dependency over a custom writer; evaluate compatibility, security, maintenance and memory use first; **not installed**; ZIP entry names are always server-generated safe relative paths (`resolveSafe`/`safeName` from `mediaStore.js`); optional entry-count and size ceilings on the *reader* side (document for CineFlow).

## 8. Failure and edge behaviour
- **CineFlow offline / token revoked mid-download:** the response ends; CineFlow resumes with range requests or restarts; snapshots are immutable so a retry is always safe.
- **Screenplay changed after export:** the handover shows "superseded by changes"; a new snapshot (revision n+1) is required; CineFlow inspects the diff before adopting (`11`).
- **Project deleted in FilmyBase:** `404`; a *withdrawn* snapshot returns `410` with a reason (never silently vanishes).
- **Two exports concurrently:** serialised per project; the second returns the first's `exportId` if content is identical.
- **FilmyBase restart:** snapshots live in the database (survive); an in-progress ZIP stream is simply retried.

## 9. What the bridge deliberately does **not** do
No FilmyBase → CineFlow push; no media upload from CineFlow; no live sync of edits; no shared DB; no execution of CineFlow prompts in FilmyBase; no exposure of unrelated projects, users, credentials, Money Meter data or provider keys.
