# 11 — Revision and Sync Protocol

**Status:** DRAFT proposal (director review: terms and state names normalised in `18`; Appendix A added). Principle: **immutable numbered snapshots; CineFlow adopts explicitly; no automatic overwrite either way.**

## 1. Vocabulary
*Snapshot* = one published blueprint (`06`), immutable. *Revision* = per-project integer 1,2,3… *Fingerprint* = SHA-256 of canonical JSON content (`blueprintFingerprint`; algorithm named inside each file). *Adopt* = CineFlow director chooses to move CineFlow's project to a revision.

## 2. Publishing
Director presses "Send to CineFlow Production" (`04` §7) → server builds the snapshot in one `REPEATABLE READ` transaction, computes the canonical hash (excluding `exportId`, `exportedAt`, `revisionMetadata`), and:
- if the hash equals an existing revision → returns that revision (no duplicate);
- else inserts revision n+1; the previous *snapshot* becomes `superseded` (kept; snapshot states are `published | superseded | withdrawn`, distinct from the project's *handover* state — see `18` §3.6).

## 3. What changes between revisions (change classes)
`screenplay_text` (dialogue/action text), `scene_added|removed|moved|renumbered`, `character|prop|environment_added|merged|retired`, `shot_division_changed` (preliminary only), `direction_changed`, `approval_changed`, `reference_changed`, `settings_changed`. The diff endpoint returns entity-level changes keyed by `uid`.

## 4. CineFlow inspection and adoption
1. CineFlow polls `/revisions` (or on user request) and shows "Revision n+1 available".
2. Director opens the **diff view**, which highlights changes touching things CineFlow owns (cast, audio, final shots, keyframes) — e.g. "dialogue D014 changed; its recorded audio is now out of date".
3. Choices per revision: **adopt all**, **adopt selected entities**, **defer**, **reject** (reported back via `production-status`: `adopted` / `rejected`).
4. Adoption never deletes CineFlow work silently: affected CineFlow items are flagged *needs review*.
5. CineFlow keeps the **mapping** `FilmyBase uid → CineFlow id` so a later revision re-attaches correctly.

## 5. Conflict rules
| Situation | Rule |
|---|---|
| FilmyBase changes text CineFlow already voiced | flagged *audio stale*; no auto-delete |
| FilmyBase deletes a scene CineFlow shot | `scene_removed` in diff; CineFlow keeps footage in an "orphaned" bin |
| FilmyBase renumbers (`SC003` → `SC004`) | uid unchanged → `renumbered`, no re-import |
| Positional re-mapping (today's identity model) | **blocked until Phase 2 repair**; snapshot declares `identityStability: positional` and CineFlow must warn |
| CineFlow edits a narrative field | not synced back in v1; CineFlow may *propose* via a future endpoint (out of scope) |
| Two revisions published rapidly | serialised; both kept; CineFlow adopts the highest it chooses |
| Snapshot withdrawn | `410`; CineFlow shows banner, keeps its adopted copy |

## 6. Status reporting back
`POST production-status` carries `acknowledged | imported | in_progress | completed | import_failed` and counts only. FilmyBase shows "transferred" only on `acknowledged` (`04` §7). FilmyBase never stores CineFlow media, prompts or costs.

## 7. Authority matrix
FilmyBase wins: story, screenplay text, narrative scene identity, character *narrative* identity, preliminary shots. CineFlow wins: everything listed as CineFlow-owned in `05` §1. Disagreements are surfaced to the director, never auto-resolved.

## 8. Failure/recovery
Interrupted adoption is resumable (CineFlow stores per-entity adoption state). Lost status reports are re-sent (idempotent). FilmyBase restore from backup may lose recent revisions → `projectUid` + `canonicalSha256` let CineFlow detect "revision 7 I hold is unknown to the server" and offer to re-publish from its copy (recommendation).


## Appendix A — Canonical JSON and fingerprint specification (DRAFT, test vectors verified)

### A.1 Canonical JSON (`sha256-canonical-json-v1`)
Based on RFC 8785 (JSON Canonicalization Scheme), restricted so every language gets the same bytes:
1. **Encoding:** UTF-8, no BOM, no insignificant whitespace.
2. **Objects:** keys sorted by **UTF-16 code-unit order** (this is JavaScript's default `sort()`; Python needs `key=lambda k: k.encode("utf-16-be")`; plain code-point sorting is **wrong** for characters above U+FFFF, vector `astral-key-order-utf16`). Duplicate keys are an error.
3. **Strings:** escape only `"` `\`, and control characters U+0000–U+001F as `\b \f \n \r \t` or `\u00xx` (lower-case hex). Everything else — including non-ASCII, U+007F, U+2028 and `/` — is written literally. A lone surrogate is an **error**.
4. **No Unicode normalisation.** Odia, Hindi and English text is hashed exactly as authored; NFC and NFD forms of the same letter hash differently on purpose (vector `nfc-vs-nfd-are-different`).
5. **Numbers:** **integers only**, range ±(2^53 − 1), written without exponent or leading zeros; `-0`, floats, NaN and Infinity are **errors** (so durations are integer milliseconds).
6. **Literals:** `null`, `true`, `false`. Arrays keep their order.
7. **Fingerprint** = lower-case hex SHA-256 of the canonical UTF-8 bytes.
**`blueprintFingerprint`** is computed over the whole blueprint object **without** `exportId`, `exportedAt`, `revisionMetadata` and `blueprintFingerprint` itself.

### A.2 Test vectors (identical output from a Python and a Node implementation; 9/9)
| name | input JSON | canonical form | SHA-256 |
|---|---|---|---|
| `empty-object` | `{}` | `{}` | `44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a` |
| `key-order-and-nesting` | `{"b":[3,2,1],"a":{"z":null,"y":true,"x":false}}` | `{"a":{"x":false,"y":true,"z":null},"b":[3,2,1]}` | `5507599e87ecf02afa143fef1d7d6596229cdbfba7bd83001092c3d0cd9ec227` |
| `odia-text-preserved` | `{"text":{"or":"ମୁଁ ଆସୁଛି, ଟିକେ ଅପେକ୍ଷା କର।","en":null}}` | `{"text":{"en":null,"or":"ମୁଁ ଆସୁଛି, ଟିକେ ଅପେକ୍ଷା କର।"}}` | `0e403d067bbeaccfd7dfb07f1ee5484d5dcf6bd4310d6172725b807670e95a03` |
| `devanagari-with-combining-marks-not-normalised` | `{"hi":"क्या यह आख़िरी बस है?"}` | `{"hi":"क्या यह आख़िरी बस है?"}` | `35f7767e74ded8ac49a284486c2de733d50d7427732744c1ba7f8823e92216b9` |
| `nfc-vs-nfd-are-different` | `{"a":"\u00e9","b":"e\u0301"}` | `{"a":"é","b":"é"}` | `f22b36490919217767bfdcc1a929138cfabb6d6f40539ea9165723e1a8cabcee` |
| `control-chars-and-escapes` | `{"s":"tab\there\nline \"q\" back\\slash \u0001 \u007f \u2028 /"}` | `{"s":"tab\there\nline \"q\" back\\slash \u0001    /"}` | `192b320f2cab5ce571795bc520172d40760d7ba5c55ce59e156b8e9fabfd1f56` |
| `astral-key-order-utf16` | `{"\ud83d\ude00":1,"\uffee":2,"a":3}` | `{"a":3,"😀":1,"￮":2}` | `4620af87ec89231ea629d026ffc70fb40c18e388ac0756e3a442d809e9359385` |
| `integers-only-large-safe` | `{"n":9007199254740991,"m":-9007199254740991,"z":0}` | `{"m":-9007199254740991,"n":9007199254740991,"z":0}` | `0718bcc1a993395710853091c26fb4fe6840fa7a6c6b6879a25a408a858d5918` |
| `array-order-preserved` | `["b","a",{"k":[]}]` | `["b","a",{"k":[]}]` | `dbf2d41ba094fafbc68eb1101db6f4002cb23d84352dffa11c8c8d2f923247c8` |

Negative vectors (both implementations reject): a float (`{"a":1.5}`), an integer above 2^53 − 1, a lone surrogate (`"\ud800"`). The synthetic sample `17` carries a `blueprintFingerprint` that both implementations recompute identically. *This proves the two reference implementations agree; it does not prove a future CineFlow implementation does — it must run these vectors.*

### A.3 `fb-content-v2` — versioned multilingual content fingerprint (PROPOSAL)
Purpose: detect any change a director would call a change, in any of the three languages. Computed per **scene** and per **dialogue line** with A.1 over:
- **Scene:** `heading`, localized heading `{en,hi,or}`, `intExt`, `location`, `timeOfDay`, `qualifier`, the ordered list of **element objects**, and `cinematicInstructionDigest` (SHA-256 of the approved cinematic-direction payloads that name this scene, sorted by uid).
- **Element / dialogue line:** `kind`, `speaker`, `speakerCharacterUid`, `extension` (V.O./O.S.), `parenthetical`, `label`, and `text` as `{en, hi, or}` (each exactly as stored; `null` where absent) — Odia taken from `ai_movie_screenplay_translations` and **only if its `source_hash` matches the current English text** (otherwise recorded as `stale` and included as `{"stale":true}` so staleness is itself a detectable change).
- **Not inside a scene's fingerprint:** screenplay order and display codes. **Order** is covered by a separate **project-level** value: `screenplayFingerprint-v2` = fingerprint of the ordered list `[ [uid, sceneFingerprintV2], … ]`, so moving a scene changes the project fingerprint but not the scene's own content fingerprint (a *moved* scene is therefore recognisable as the same scene).
- Algorithm name is stored with every value (`fb-content-v2`); a future change is `fb-content-v3`, never an in-place redefinition.
**Compatibility with existing projects (verified, `18` §3.2):** the legacy hash covers only `kind|speaker|text` and `[heading, element hashes]`; it is **kept exactly as is** and still exported as `contentHash`. v2 is computed additively (new column in Phase 4) lazily on first export/analysis. No legacy value is rewritten. A project whose only change is a parenthetical, an extension, an Odia line or a reorder will show a **v2 change with an unchanged legacy hash** — that is the intended improvement and is a test case in `14`.
**Open items:** the exact element-level storage of Odia (`ai_movie_screenplay_translations.content` JSON shape) has not been inspected for this appendix and must be read (read-only) at the start of Phase 4; scene-matching similarity thresholds are a Phase 4 design decision for the director.
