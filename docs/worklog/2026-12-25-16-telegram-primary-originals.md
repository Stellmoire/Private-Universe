# Telegram-primary originals — #16

Baseline: 9677aa2 on 2026-12-25 (Stellmoire/Private-Universe main).
Owner: #16. Related: #102 (PostgreSQL), personal media requires separate admission and scoped Telegram storage design.

## Before implementation

Goal: bounded canonical PostgreSQL retention mode, so confirmed Telegram originals may stop occupying persistent server media storage after exact-size/SHA-256 independent remote readback; retain thumbnails and protected metadata. Preserve default mirror behavior, ACL, server-mediated remote retrieval and existing content.

Scope: private-media file API, canonical PostgreSQL storage worker, explicit main runtime mode, rehearsal/runtime accounting, synthetic regression, deployment docs. No user media, tokens, live config, Telegram sends or production cleanup in this PR.

Acceptance: default retains originals; opt-in remote-only mode verifies exact Telegram readback and matching confirmed receipt; local original is removed only after metadata commits; failures preserve data/fail closed; remote-only server starts only with mirror mode; same-origin image/video ACL still work; My Space remains local and is prominently documented. Tests and deployment gates required before changing production mode.

Risks: Telegram loss/account sanctions and recovery latency; interrupted remote eviction could leave orphan local bytes. Existing #16 requires a verified independent recovery copy and live rollback acceptance before destructive production cleanup. Activation must remain disabled until these are documented.

## Evidence

Not yet implemented; no production mutation. Actual test/PR/CI status appended after checks.

## Implementation (isolated branch, no production changes)

- Opt-in canonical PostgreSQL-only `MEDIA_ORIGINAL_RETENTION=telegram-primary`, `keep-local` default; rejected for SQLite/non-mirror mode.
- Canonical worker uses fresh exact remote digest/size readback and matching confirmed Telegram receipt before transactional transition to `remote`, then removes verified private original; retries do not erase thumbnails or personal media.
- Startup detects residual local original bytes left after committed transition, removing only verified copies with confirmed receipts.
- Runtime accounting understands canonical `remote` records but rejects remote-only personal objects and unconfirmed remote receipt states.
- Synthetic file API test and disposable PostgreSQL 18.7 integration added; see final verification section below.

## Release gates still open

- Native PostgreSQL backup/restore and maintenance require local originals and have not yet been adapted to remote-only data. Do **not** set the new production flag until independent off-host backup/readback and remote-only restore are tested and approved.
- No Telegram live test, production deletion, backend cutover, My Space relay or deployment in this slice. Keep existing server originals intact.

## Verification on 2026-12-25

- `npm run check`: PASS.
- `node --test test/private-media-files.test.mjs test/postgres-runtime.test.mjs`: 6 PASS, 0 FAIL.
- `npm test`: 134 PASS, 0 FAIL, 2 SKIP.
- Disposable isolated PostgreSQL 18.7 fixture: `VELOUR_PG_FIXTURE=disposable node --test test/postgres-import.test.mjs`: 15 PASS, 0 FAIL, 1 SKIP; includes live database transition, receipt/readback, accounting and crash-leftover cleanup. Test relay was synthetic, not real Telegram.
- `git diff --check`: PASS. No CI or deployment performed yet.

## Next

Draft PR review, exact-head CI. Then a separate gated backup/restore acceptance slice, independent off-host recovery and live Telegram round-trip, followed by operator-controlled enablement. My Space requires separate scoped media transport design.

## Continued on 2026-12-25 — remote-only recovery

- Offline PostgreSQL inspection accepts canonical remote-only rows **only** with matching confirmed Telegram receipts, validates local thumbnail and local-byte accounting, and refuses remote-only personal media.
- Optional trusted private relay readback rehydrates original bytes into a self-contained native format-2 snapshot after exact SHA-256/size verification. Exports metadata normalized to `local` with corrected storage usage, leaving source records untouched. Absent/bad readback fails closed; the entrypoint requires explicit operator relay confirmation and identity verification.
- Startup residual cleanup now performs fresh remote readback before deleting an available local original; Telegram outages retain the residual bytes.
- Expected future gates: independent off-host encrypted snapshot, production relay readback acceptance, My Space architecture, and release governance. No production config changes or live media deletion.

## Remote-only backup validation (isolated fixtures)

- Tested on two separate disposable PostgreSQL 18.7 containers. The source includes `remote` canonical originals with **no** persistent local object, while My Space originals remain local. The offline snapshot materializes remote originals through a synthetic verified transport and normalizes both restored location and local byte accounting.
- Tested that missing remote retrieval and corrupted remote bytes fail closed without modifying source metadata. Restored bundle was imported into a completely empty, separately validated PostgreSQL target; SHA-256, media bytes, row/count parity and local storage accounting validated.
- Tested authenticated HTTP video full and byte-range reads after local original eviction, and unauthorized access rejection. During startup cleanup a simulated Telegram outage retained local residual bytes until successful re-verification.
- `npm test`: 134 PASS, 0 FAIL, 2 SKIP. Disposable integration: 16 PASS, 0 FAIL, 1 SKIP (remote-only full restore included). `npm run check`: PASS. Initial PR head `50c5afc` GitHub Actions CI run 259: successful. New head CI still pending publication.
- Remaining release prerequisites: real Telegram relay/on-device acceptance, independent encrypted off-host copy and restore with real retained data, repeatable backup schedule and integrity monitoring, My Space destination design and explicit production deployment approval. Neither merge nor production retention has been executed.

- Scoped My Space follow-up opened as #159; no personal private objects were uploaded or touched.

## Integrated with current PostgreSQL/My Space release code — 2026-12-25

- Reconciled the canonical Telegram-primary branch with current `main` at `08b9bf7` (#159 My Space encrypted native recovery). Resolved main/runtime/repository/maintenance/backup/test conflicts by retaining both canonical and encrypted personal recovery paths. The two modes have independently confirmed receipts, separate original-location accounting and separate explicit operator release flags.
- Canonical retention remains **disabled by default** (`MEDIA_ORIGINAL_RETENTION=keep-local`). Enabling `telegram-primary` now additionally requires `CANONICAL_MEDIA_OFFHOST_RESTORE_CONFIRM=operator-verified-independent-restore`, PostgreSQL and verified private forum mirror. The background worker runs only after /healthz is live, verifies a fresh remote object, binds the receipt file/message identity across the atomic `remote` transaction, then unlinks only a SHA-256 verified original. Startup/crash residue cleanup re-verifies the receipt in small batches; thumbnails and personal files remain intact.
- Offline native PostgreSQL backup handles both canonical confirmed Telegram documents and independently encrypted personal Telegram documents in the same snapshot: originals rehydrated and verified, exported local accounting normalized, source DB unchanged; missing provider/keys/corrupt bytes fail closed.
- Integrated synthetic tests check canonical verified eviction, video access and native recovery alongside two personal encrypted scopes and pending ciphertext. Complete independent PostgreSQL restore must validate both object categories on the same empty database.
- Isolated CI-2 validation: `npm run check` PASS; `node --test` excluding the single FFmpeg-dependent video fixture PASS (147 pass, 0 fail, 2 skipped); `npm run check:public` PASS (224 files). Full `npm test` produced one environment failure because FFmpeg is not installed on CI-2, not a feature assertion failure. CI-2 has no Docker daemon; PostgreSQL 18.7 and video must pass exact-head **GitHub-hosted CI**, not be claimed as locally tested here.
- No production data was copied, migrated, removed or altered during integration. Existing live PostgreSQL app/relay remain healthy in mirror mode. This code merge, if approved, **is not operational acceptance**: real off-host encrypted snapshot+key restore, real private Telegram round-trip, controlled rollback and user device gallery/video latency measurements are still required before enabling deletion.
