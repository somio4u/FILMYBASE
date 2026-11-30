# 09 — Database Migration Plan

> **Director review (Phase 1):** decisions, corrections and terminology are recorded in `18_DIRECTOR_DECISIONS.md`, which wins on any conflict. Contracts remain DRAFT, conditionally approved, not frozen.

**Status:** DRAFT proposal. Nothing has been run. All changes are **additive**; no table, column, row or constraint is dropped or altered in meaning.

## 1. How FilmyBase changes its schema today (FACT, `00` §4)
There is no migration tool and no schema-version table. Each area has an idempotent `ensure*Schema(pool)` function (`CREATE TABLE IF NOT EXISTS`, `ALTER TABLE … ADD COLUMN IF NOT EXISTS`) that runs at server start; `productionSchema.js` fixes the order. **Recommendation:** follow the same pattern for v1 (a new `ensureBridgeSchema` registered **last** in `productionSchema.js`), so the change style matches the codebase. A schema-version table is *proposed* but optional (**D-10 APPROVED**: introduce a `schema_versions(area TEXT PRIMARY KEY, version INT NOT NULL, applied_at TIMESTAMPTZ DEFAULT now(), note TEXT)` table, additive; existing `ensure*Schema` functions keep working and simply record their version; nothing is blocked if the row is missing).

## 2. Proposed additions

### 2.1 Columns on existing tables (all nullable or defaulted)
| Table | Column | Type / default | Purpose |
|---|---|---|---|
| `production_settings` | `production_mode` | `TEXT NOT NULL DEFAULT 'express' CHECK (IN ('express','professional'))` | `04` |
| `production_settings` | `professional_text_ai` | `BOOLEAN NOT NULL DEFAULT TRUE` | `04` §4.3 |
| `ai_movie_projects` | `project_uid` | `UUID` (backfilled, then `UNIQUE`) | immutable cross-system id |
| `ai_movie_projects` | `project_code` | `TEXT` (backfilled from title, de-duplicated, then `UNIQUE`) | human code in file names |
| `production_scenes`, `production_assets`, `production_shots`, `production_scene_elements` | `uid` | `UUID` (backfilled with `gen_random_uuid()`) | stable entity id independent of `SC001`-style codes |
| stage-approval store (`auto_production_job`/`stage_status` JSON in `ai_movie_projects`) | — | **no column**; add `approved_by`, `approved_at` **inside the existing JSON** | records who/when (FilmyBase records no approver today; see `02`) |

`gen_random_uuid()` needs PostgreSQL ≥ 13 or `pgcrypto`; **UNVERIFIED** which Postgres version Supabase runs — step 0 of migration is to check (`SELECT version()`).

**Uid stability caveat (FACT from audits):** scene identity today is *positional* (`source_key` `b{beat}s{scene}`), so inserting a scene can re-map ids. Adding `uid` columns does not fix that; the **Phase 2 repair** (content/move-aware matching) must land before uids can be called "stable" in the contract. Until then the snapshot reports `identityStability: "positional"` in `capabilities`.

### 2.2 New tables
```sql
-- credentials for CineFlow (never reuses `sessions`)
bridge_integrations(
  id SERIAL PK, name TEXT NOT NULL, token_prefix TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,            -- SHA-256 of the full token; token itself shown once
  scopes TEXT[] NOT NULL DEFAULT '{blueprint:read}',
  created_by INT REFERENCES users(id), created_at TIMESTAMPTZ DEFAULT now(),
  expires_at TIMESTAMPTZ, revoked_at TIMESTAMPTZ, revoked_by INT, last_used_at TIMESTAMPTZ)
bridge_integration_projects(integration_id INT REFERENCES bridge_integrations ON DELETE CASCADE,
  project_id INT NOT NULL, PRIMARY KEY(integration_id, project_id))

-- immutable published snapshots
production_export_snapshots(
  id SERIAL PK, project_id INT NOT NULL, revision INT NOT NULL,
  export_id UUID NOT NULL UNIQUE, schema_version TEXT NOT NULL,
  canonical_sha256 CHAR(64) NOT NULL, payload JSONB NOT NULL,
  created_by INT, created_at TIMESTAMPTZ DEFAULT now(), reason TEXT,
  withdrawn_at TIMESTAMPTZ, withdrawn_reason TEXT,
  UNIQUE(project_id, revision), UNIQUE(project_id, canonical_sha256))
-- trigger forbid_snapshot_change(): block UPDATE/DELETE of every column except withdrawn_at/withdrawn_reason (same idea as the existing timeline-snapshot trigger)

-- per-project handover state (one row per project)
production_handover(project_id INT PK, status TEXT NOT NULL, current_revision INT,
  approved_by INT, approved_at TIMESTAMPTZ, updated_at TIMESTAMPTZ DEFAULT now())

-- CineFlow reports (metadata only) + idempotency
bridge_status_reports(id SERIAL PK, integration_id INT, project_id INT, report_id UUID,
  idempotency_key UUID, revision INT, status TEXT, payload JSONB, received_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(integration_id, report_id))

-- audit
bridge_audit_events(id BIGSERIAL PK, at TIMESTAMPTZ DEFAULT now(), integration_id INT, token_prefix TEXT,
  project_id INT, method TEXT, route TEXT, status INT, bytes BIGINT, duration_ms INT, client_version TEXT, ip INET, request_id TEXT)
```
Size note: `payload JSONB` snapshots may be large for long films (UNVERIFIED size; the sample is tiny). Fallback: store compressed `BYTEA`; decided at implementation after measuring a real project (read-only).

### 2.2b Additions required by the director's review (still proposals; nothing run)
| Item | Purpose |
|---|---|
| `uid UUID` on the four production tables (as §2.1) **plus** `lineage JSONB` (`origin`, `predecessorUids`, `reconciliation`) and `retired_at TIMESTAMPTZ` | permanent identity separate from code/order/source id (`18` §3.1). **No identity migration in Phase 1; Phase 4 backfills 1:1, recorded as `imported`.** |
| `content_fingerprint_v2 CHAR(64)` + `content_fingerprint_algo TEXT` on `production_scenes` and `production_scene_elements` | `fb-content-v2` stored **beside** the legacy `content_hash`/`text_hash`, which are never rewritten |
| `ai_movie_screenplay_translations.scene_uid UUID` (nullable) | re-key translations through uid additively; `scene_key` stays |
| `production_handover.override JSONB` | the D-6 director override (who, when, reason, scene uids) |
| stage approver/time | **D-17:** Phase 2 stores `approvedBy`/`approvedAt` inside the existing `stage_status` JSON (no migration); Phase 4 may add columns |
| `production_settings.ai_operation_controls JSONB DEFAULT '{}'` | per-operation AI control (D-2) |
| `schema_versions` | D-10 |

### 2.3 Not added
No change to `concepts`, `screenplay_scenes`, drafts, writer-learning tables, Money Meter tables, `sessions`, `users`.

## 3. Order of operations (when approved)
0. **Backup** (§4). 1. Run on a **local scratch copy** of a restored backup first. 2. Add columns (nullable) → 3. backfill in batches (`uid`, `project_uid`, `project_code`) → 4. add `UNIQUE`/`NOT NULL` only after backfill verified → 5. create new tables → 6. register `ensureBridgeSchema`. Each step is idempotent so a crashed boot can be retried.

## 4. Backup (before any production change)
`pg_dump` of the Supabase database (custom format) to a **file outside the repo**; record size and `pg_restore --list` check; keep until the migration has run in production for an agreed period. **UNVERIFIED:** whether the Supabase plan includes point-in-time recovery — the director should confirm in the Supabase dashboard.

## 5. Rollback
See `15`. Summary: new tables/columns are inert if the new code is rolled back (old code ignores them); `DROP` of new objects is a *separate, optional, director-approved* step. No data loss path exists in forward migration.

## 6. Verification queries (read-only, after migration)
Counts of rows with `uid IS NULL` (must be 0); `project_code` duplicates (must be 0); `SELECT production_mode, count(*) FROM production_settings GROUP BY 1` (all `express`); trigger test on a scratch DB (UPDATE of a snapshot must fail).
