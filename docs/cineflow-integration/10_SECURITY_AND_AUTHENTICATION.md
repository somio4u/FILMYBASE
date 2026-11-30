# 10 — Security and Authentication

> **Director review (Phase 1):** decisions, corrections and terminology are recorded in `18_DIRECTOR_DECISIONS.md`, which wins on any conflict. Contracts remain DRAFT, conditionally approved, not frozen.

**Status:** DRAFT proposal. Findings about today's system are in `02` (evidence flags there).

## 1. Today (FACT, verified in audit; see `00` §5, `02`)
scrypt password hashes; session tokens in `sessions`; `Bearer` accepts **session tokens only**; no machine credentials; no CORS/Origin check beyond the platform default, no CSRF protection, **no rate limiting**; all `/api/production/*` routes are admin-only but check only that the project *exists*; `/api/production/media/:id` is project-agnostic. These are reasons the bridge must **not** reuse the session system or the existing media route.

## 2. Bridge credentials
- **New token type** `fbb_<prefix>_<secret>` (≥ 256 bits random). Stored only as SHA-256 hash + visible prefix; shown **once** at creation. Separate table (`09`), separate gate (`bridgeAuth.js`); a session token or password never authenticates the bridge, and a bridge token never authenticates the web app.
- **Scopes:** `blueprint:read` (default), `status:write` (explicit). No scope can read users, credentials, Money Meter, drafts of other projects, or provider keys.
- **Project allow-list** per integration; not-granted and non-existent are indistinguishable (404).
- **Lifecycle:** created/revoked by an admin in the UI (`12`); optional `expires_at` (recommend 90 days, rotate by creating a second token first); `revoked_at` checked on **every** request (no cache > 30 s); `last_used_at` updated.
- **Transport:** HTTPS only (Render terminates TLS); reject plain HTTP in production; HSTS recommended.
- **CineFlow side (recommendation for the handover spec):** store the token in the macOS **Keychain**, never in project files, logs, exports or crash reports.

## 2b. Director review additions
- **Media authorisation = project membership AND snapshot membership** (a media id is served only if a published snapshot of that project that this token may read references it).
- **Revocation:** `revoked_at` checked on every request; no cache longer than 30 s; revoking also invalidates in-flight ZIP streams at their next chunk boundary (recommendation).
- **Archive extraction limits (reader side, written into the manifest `reader` block):** max entries, max total uncompressed bytes, max single-file bytes, max compression ratio, no nested archives, no absolute or `..` paths, no symlinks, no duplicate names (case-insensitive), allowed MIME/extension list.
- **Checksums:** SHA-256 of every file verified before use; `blueprintFingerprint` recomputed using the canonical JSON spec (`11` App. A).
- **CSRF:** required on all *new* director-facing routes (D-11 approved).
- **No production credentials or private screenplay content** in diagnostic output or Git commits.

## 3. Request hardening
Per-token rate limit + `429`; request size caps; strict content-type; `Idempotency-Key` on writes; `nosniff`, `Cache-Control: private` on media; no Drive URL or storage path ever returned; ZIP entry names server-generated and validated against `^(?!/)(?!.*\.\.)` (use `resolveSafe`/`safeName` from `mediaStore.js`); reader-side limits advised in the manifest (`08`). Error bodies never include stack traces, SQL or secrets. Structured logs carry `requestId`, never the token.
- **Do not log** screenplay text or media bytes in audit events.

## 4. Data exposure rules
Export **only** production-relevant fields in `06`. Excluded always: password hashes, session tokens, API keys (Gemini/Vertex/Drive), Money Meter spend and limits, other users' drafts, writer-learning data, other projects. Provider facts are labelled **estimates / unverified** in `capabilities`.

## 5. Threats considered
| Threat | Control |
|---|---|
| Stolen token | scoped read-only, revocable, project allow-list, expiry, audit trail, rate limit |
| Token in logs | never logged; prefix only |
| Enumeration of projects | uniform 404 |
| Path traversal via ZIP / media | server-generated names; project-scoped `WHERE id=$1 AND project_id=$2` |
| Malicious package into CineFlow | SHA-256 per file, entry-count/size limits, no executable types, path validation on the reader |
| Replay of status write | `Idempotency-Key` + `reportId` uniqueness |
| Snapshot tampering | immutable trigger + canonical SHA-256 + ETag |
| CSRF on director actions | **existing gap**: new director routes (`/handover*`, `/admin/bridge/*`) should require a custom header (e.g. `X-Requested-With`) or Origin check — recommend adding for the new routes only (decision D-11) |
| Confused deputy (CineFlow writes narrative data) | no such endpoint exists in v1 |

## 6. Pre-existing issues to fix independently (not part of the bridge)
Recorded in `02` (e.g. project-agnostic media route, no rate limit, no approver recording). They are **not** touched in Stage 1.

## 6b. Added in Phase 1
`server.js:261` connects to the hosted database with `rejectUnauthorized: false` (certificate not verified) — fix independently by pinning the provider's CA; not part of the bridge and not changed in Phase 1.

## 7. Privacy
The bridge exports the director's creative IP; the token is the only guard. Treat packages as confidential files; the handover spec tells CineFlow not to put them in cloud sync folders unless the director chooses.
