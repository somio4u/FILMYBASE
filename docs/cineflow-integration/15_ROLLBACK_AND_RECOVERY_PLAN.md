# 15 — Rollback and Recovery Plan

> **Director review (Phase 1):** decisions, corrections and terminology are recorded in `18_DIRECTOR_DECISIONS.md`, which wins on any conflict. Contracts remain DRAFT, conditionally approved, not frozen.

**Status:** DRAFT.

## 1. Principles
Additive schema; feature flags by mode (default Express); one phase per deploy; backup before every schema-touching deploy; never delete data to roll back.

## 2. Before each deploy
`pg_dump` to a file outside the repo; note current `main` commit; confirm full `npm test`; confirm Render's previous deploy is available for instant rollback (Render keeps prior deploys — **UNVERIFIED** retention on this plan).

## 3. Rolling back code
Re-deploy the previous commit (Render dashboard "Rollback" or revert on `main`). New tables/columns stay but are ignored by old code (all nullable/defaulted, no old code reads them). Express behaviour is unchanged because `production_mode` defaults to `express`.

## 4. Rolling back data
- New objects are **not dropped automatically**. Optional cleanup script (director-approved) drops bridge tables/columns *after* confirming nothing needs them.
- If a backfill misbehaves: columns are nullable, so set back to `NULL` and re-run; `UNIQUE` added only after verification.
- Full restore from `pg_dump` only for disasters; it loses data created after the dump, so used last.

## 5. Bridge-specific recovery
Compromised token → revoke in UI (effective ≤ 30 s), review audit log, rotate. Bad snapshot → **withdraw** (never delete); publish corrected revision. Snapshot table corruption → rebuild latest from live data (deterministic) and compare hashes. Package interrupted → re-download.

## 6. Mode rollback
B → A allowed per `04` §4.4; open handover marked `withdrawn`; nothing deleted.

## 7. What cannot be rolled back
Anything CineFlow already imported (outside FilmyBase) — hence explicit adoption and withdrawn banners (`11`). Audit rows are append-only.

## 8. Drill
Before pilot: restore a backup to a scratch DB, run migration, run the full suite there, then run the rollback and confirm the old build still passes.
