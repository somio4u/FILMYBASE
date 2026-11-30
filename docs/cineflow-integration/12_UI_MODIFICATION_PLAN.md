# 12 — UI Modification Plan

> **Director review (Phase 1):** decisions, corrections and terminology are recorded in `18_DIRECTOR_DECISIONS.md`, which wins on any conflict. Contracts remain DRAFT, conditionally approved, not frozen.

**Status:** DRAFT proposal. Front end is `app/frontend/src/App.jsx` (≈ 20k+ lines, monolith) and `ProductionStudio.jsx` (`01`). Changes are additive and gated by project mode so Express users see nothing new until they opt in.

## 1. Project settings
- **Production mode selector** (Express / CineFlow Professional) in the AI Movie production settings area, with a plain-language description and a confirmation dialog when switching (`04` §4.4). Shows current handover state.
- **"Use FilmyBase text AI in Professional mode"** toggle (`professional_text_ai`).

## 2. Production Studio (Professional mode)
- Paid-media buttons (pictures, voices, video) show **disabled with the reason** ("Made in CineFlow") rather than disappearing; existing media stays viewable — Image, Video and Audio Studios stay accessible **read-only** in Professional mode where appropriate (**D-3-UI APPROVED**).
- **Per-operation AI controls** (D-2): a short list of text-AI operations, each with its own allow/deny switch and a recorded change.
- **Mode switch with running jobs:** a dialog listing running paid jobs (count, estimated cost) with *wait / let finish / cancel (confirm)* — never silent.
- **D-6 override dialog:** "Send without complete shot division" requires a typed reason and shows which scenes are affected; the override is shown on the handover panel afterwards.
- Auto Production panel: finishing step text changes to "Check handover readiness" (no Blueprint auto-approval). It keeps the **progress rule** from `CLAUDE.md`: current step, elapsed time, survives reload.
- Directions: pending directions are **not auto-approved**; a banner lists how many wait.

## 3. Fix first: stage/counter truthfulness (Phase 2)
Before adding anything, the screenplay/production mismatch must be repaired (`02` §3): the "67 shots ready" banner, zero counters, "approved" indicators that are invented when `stage_status` is `{}`, and the stale stored `auto_production_job.message`. UI rule: **a stage badge shows "Approved" only if a recorded approval exists**; otherwise "Not recorded". Counters derive from live `production_*` rows, not from a stored message.

## 4. Handover panel ("Send to CineFlow")
A new tab/section in Production Studio, visible in either mode:
1. **Readiness checklist** (from export-readiness validation, `04` §6.1): green/amber/red items, each linking to the place to fix it.
2. **Preliminary plan summary**: scenes, dialogue lines, characters/props/environments, shots (preliminary), pending directions, missing data.
3. **Optimizer (optional, advisory)**: opens the **Shot Optimizer** — today unreachable (`App.jsx:9230`, `:14554`; `02` §5). Reach it from this panel; in Professional mode hide "budget" mode, show cinematic-risk notes, per-group accept/reject (`04` §6.2).
4. **Director approval** button ("I approve this plan for CineFlow") recording user and time.
5. **Send to CineFlow Production** → creates snapshot n; shows revision, fingerprint (short), created time.
6. **Downloads/status:** "Download offline package (.zip)" (metadata-only option), and a status line: *Not sent / Exported — waiting for CineFlow / Acknowledged by CineFlow (time, client version) / Superseded by changes / Withdrawn*. "Imported manually" self-declaration button for offline use.
7. **Revision history** list with diff summary.
8. **Take production back** (withdraw) with confirmation.
All long actions (snapshot build, ZIP build) show progress (step, elapsed) and survive reload (store a job row; poll).

## 5. Admin → Integrations
Create integration (name, project allow-list, scopes, expiry) → token shown **once** with copy button and Keychain advice; list with prefix, last used, status; revoke; **audit log** view (time, route, status, client version).

## 6. Wording
Plain English, no jargon; estimates labelled "estimate"; the existing "Approve"/"Locked" wording rule (no role suffix, `CLAUDE.md` 2026-08-13) is kept.

## 7. Out of scope
No CineFlow screens; no media upload UI; no live-sync UI.
