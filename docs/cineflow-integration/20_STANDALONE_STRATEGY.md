# 20 — Standalone Strategy (FilmyBase and CineFlow become independent)

**Recorded:** Phase 2 authorisation. **This supersedes the integration direction in `04`–`16` for scheduling purposes only; those documents are preserved unchanged as historical designs and as input for a possible future package export.**

## 1. Strategic change
CineFlow AI will be developed as a **completely independent, local-first filmmaking application**. FilmyBase continues as an independent story-development, screenplay-writing and AI-filmmaking application. **No immediate integration between the two is required.** The immediate objective is to improve FilmyBase for its existing users.

## 2. Deferred (do not implement)
CineFlow Production Bridge API · machine integration credentials · cross-application authentication · live synchronisation · shared databases · CineFlow-specific Professional Production mode · external production status reporting · CineFlow application development.
An **optional universal production package export** (a self-contained, versioned ZIP of the screenplay/blueprint that any tool could read) may be considered later (new Phase 9).

## 3. What is preserved
All 20 earlier documents and the draft contracts (`06`, `07`, `08`, `17`) stay in the repository, marked DRAFT / deferred. Reusable ideas that remain valuable to FilmyBase on its own: the bug and risk report (`02`), the repair proposals (`19` §9), permanent identity and multilingual fingerprint designs (`18` §3.1–3.2, `11` Appendix A), approval-gate analysis, cost-protection findings, and the export-package thinking.

## 4. Revised FilmyBase roadmap
| Phase | Scope | Status |
|---|---|---|
| 1 | Safety preparation and baseline verification | **Completed** (858/858 tests) |
| 2 | Screenplay approval and production synchronisation repairs | **Authorised now** (report `21`) |
| 3 | Blueprint and Shot Optimizer restoration | needs separate approval |
| 4 | Security and project access hardening | needs separate approval |
| 5 | Permanent identities and multilingual integrity | needs separate approval |
| 6 | AI generation reliability and cost protection | needs separate approval |
| 7 | Cinematic workflow and usability improvements | needs separate approval |
| 8 | Automated testing and deployment safety | needs separate approval |
| 9 | Optional universal production package export | needs separate approval |
| 10 | Final testing and controlled deployment | needs separate approval |
If a **critical security issue** is found at any point it is reported immediately with a recommendation whether to act earlier than its phase.

## 5. Decisions after the strategic change
| ID | Status now |
|---|---|
| D-13 identity reconciliation | approved **in principle** for Phase 5; ambiguous matches need director confirmation; exact fingerprint matches are **not** accepted automatically when several candidates exist |
| D-14 multilingual fingerprint v2 | approved in principle; legacy fingerprints preserved |
| D-15 canonical JSON | remains **draft** for future use |
| D-16 Phase 2 scope | **approved with safeguards** (see `21`) |
| D-17 approval metadata inside `stage_status` JSON | approved |
| D-18 CineFlow mode switching | **deferred** |
| D-19 provider operation tracking | approved for *investigation* in Phase 6 |
| D-20 streaming ZIP library | **deferred** |
| D-21 production diagnostics and backup verification | remain **owner-side** tasks |
| D-22 approve-all / last-beat register production info only | approved: **no automatic paid generation** |
Integration-specific approvals from `18` (D-3 bridge source, D-3-UI, D-6 override, D-9, D-10 bridge tables, D-11 CSRF *for bridge routes*, D-12 AJV for the contract, bridge security items) are **deferred**; items that benefit FilmyBase alone (CSRF and project-access hardening, schema-version tracking, identity, multilingual integrity) move to the phases above.

## 6. Phase 2 safeguards in force
No production database access; no schema change or migration; `schema.sql` not executed; no paid AI; no modification of existing production projects; local disposable test database only; the real cause of the earlier "67 shots vs zero" screen **remains unverified against production data**, and no claim is made that any real project is repaired.
