# #159 — Private My Space encrypted media in existing Telegram forum

Baseline: `origin/main` at `fe3d652` (2026-12-25), branch `feat/159-encrypted-personal-media`. Separate from draft canonical retention PR #158; no production mutation.

## Before implementation

- Owner issue: #159; relate #16 and #102. User wants one shared private Telegram forum, **encrypted original** bytes for My Space, not a second chat.
- Contract: current `.bin` is just a filename. Plaintext SHA/size check is not encryption. Existing canonical forum and relay must keep working. Data encryption keys must not live in public repository, browser or Telegram.
- Bounded slice: versioned authenticated envelope, scoped derivation of per-workspace keys, exact original and ciphertext digests, safe bridge to existing trusted relay and tests with live synthetic HTTP relay. No per-personal persistent migration or quota cleanup until scoped journal, database/backup/restore and key-provision gates are complete.
- Acceptance: original does not appear in Telegram transport; two workspaces cannot decrypt each other's files or substitute ciphertext, corrupted payload fails; existing canonical attachments continue to round-trip and old plaintext never becomes falsely labeled encrypted. Validations on MIME, length, identity, nonce, key file and topic. CI/test evidence recorded below.
- Risks: key loss is irreversible; Telegram sizes/timings still visible; existing relay journal dedup and topic registry can link ciphertext across workspaces unless random nonces and workspace-bound receipts; no live data replacement before tested rollback.

## Evidence

Not started. Synthetic fixtures only, staged draft PR. Existing #158 remains independent.

## Implementation

- Added `server/personal-media-crypto.mjs`: versioned AES-256-GCM envelope, per-workspace HKDF key derivation, strict 0600 master key reader, random nonce, authenticated original descriptor and independent ciphertext SHA, and an opaque topic ID from a keyed HMAC. Does not publish original type/sha in Telegram filename.
- Added staged `server/personal-encrypted-relay.mjs`: transport adapter across the current relay, validating topic/forum identity, sending only `application/octet-stream` encrypted documents, independently retrieving ciphertext and decrypting after digest verification. A process-local one-shot guard rejects accidental repeat calls; a durable backend journal remains a release prerequisite.
- Existing relay/local Telegram adapter and media journal accept exactly `application/octet-stream` in addition to prior supported image/video/audio types. No existing gallery routing, private workspace DB or production backend setting changed.
- Added synthetic tests for two workspace scopes sharing one forum, ciphertext secrecy against plaintext comparison, random nonces, wrong keys/workspaces/MIME, corrupt bytes, invalid headers, permissions, old canonical compatibility, and repeat send refusal.

## Outstanding gates

- This is NOT a complete user-facing My Space feature. Cannot enable personal Telegram uploads or remove local originals without schema migration, durable workspace-scoped ciphertext/outbox/receipt ledger, reliable ambiguous-result recovery, authenticated remote-only gallery reads and range responses, backfill, separately backed-up master key, independent offline restore and operator-approved real Telegram acceptance. No production config, real Telegram sends or deletions in this slice.
- An official forum being private does not eliminate ciphertext size/time/filename metadata exposure. Keep forum membership limited and exclude real user IDs from topic names. Key loss means irrecoverable media.

## Verification on 2026-12-25

- `npm run check`: PASS, including new encryption/relay modules.
- `node --test test/personal-media-crypto.test.mjs test/personal-encrypted-relay.test.mjs test/storage-relay.test.mjs`: 9 PASS, 0 FAIL.
- `npm test`: 139 PASS, 0 FAIL, 2 SKIP (141 total).
- `npm run check:public`: PASS (207 tracked files at runtime, prior to commit).
- `git diff --check`: PASS. All media and keys in tests are generated fixtures only. No live Telegram send/production key/deployment performed.

## Release decision

Hold in Draft: crypto+transport boundary only. Exact-head GitHub-hosted CI still to run. No DB schema or authentication integration changed. Owner issue #159 remains open for persistent per-workspace outbox/receipt, authorization, remote reads, backup/restore, key recovery and controlled cutover. No production deletion or change to #158.

## Continued — durable PostgreSQL outbox and opt-in reader (#159)

- Added `server/personal-media-ledger.mjs` as a non-auto-applied per-workspace additive DDL contract and trusted read/write journal. Requires matching source original inside the workspace before staging ciphertext. State machine: `pending` → `uncertain` committed before external send → `received` with durable Telegram receipt → independent remote verification → `confirmed` and ciphertext BYTEA cleanup. Duplicates and unknown outcomes never cause blind resend. A restarted reader may verify `received` without upload; `uncertain` requires offline reconciliation. This is NOT a deployed schema migration.
- `createPersonalEncryptedRelay.uploadOnce` accepts a trusted receipt callback, committing `received` before potentially failing readback; existing no-callback behavior unchanged.
- The scoped PostgreSQL repository now offers an internal personal-only ledger factory, with no background process, encryption key provision or automatic uploads.
- Added optional `personalRemoteOriginals` reader to `createApp` (defaults off). Only an authenticated personal workspace can resolve a remote original; authorization is rechecked after Telegram decrypt/readback. Corrupt ciphertext fails closed with 503; no local fallback on remote-marked media.
- Isolated PostgreSQL 18.7 test exercises two workspaces and same-SHA independent ciphertext, persistent receipts and restart, corrupted remote HTTP response, missing login, and send-timeout rejection. All server originals preserved.
- Still blocked for production: explicit offline schema/backup/restore upgrade, durable uncertain-send reconciliation, off-host encrypted recovery, key rotation/recovery, real Telegram acceptance, operator-approved rollout. No code merge, live file mutation or switch of media retention.

## Verification — second implementation slice (2026-12-25)

- Isolated WSL Node.js 22.22.1: `npm run check` PASS; `npm test` 139 PASS / 0 FAIL / 2 SKIP; `npm run check:public` PASS.
- Disposable isolated PostgreSQL 18.7 (unix socket, unprivileged fixture role): `VELOUR_PG_FIXTURE=disposable node --test test/postgres-import.test.mjs` 15 PASS / 0 FAIL / 1 SKIP. Database fixture contains two independent scoped ciphertext journals, durable received→confirmed restart and no resend on uncertain upload, and authenticated HTTP reads from Telegram-backed originals. A deliberately misbound cross-workspace source returns 503; corrupted remote ciphertext also returns 503; unauthenticated API returns 401.
- `git diff --check` PASS. No live Telegram upload or production file mutation, cleanup, runtime config, schema migration or key provisioning performed.
- Safety HOLD: DDL shown as a constant for an isolated test only; a reviewed schema upgrade plus native backup/restore and master-key recovery must precede deployment. Internal personal remote reader remains disabled by default; live media untouched.

## Continued — first-class in-app autosync pipeline (2026-12-25)

- `createApp` stages a new My Space upload from the existing personal gallery POST route through an optional server-only coordinator. HTTP success includes `storageState=queued` if encrypted DB staging completed, or `local-pending` if the original remains safe locally but staging did not finish. An HTTP post-insert staging failure never turns a successful photo insert into an ambiguous upload error. Existing canonical and disabled behavior remains unchanged.
- Added `server/personal-media-coordinator.mjs`: single-process serialized worker, auto pending/received handling, and workspace-scoped scan of untracked existing local original files for crash recovery. No browser secrets or Telegram API coupling; failures retain local bytes. An image is sent once after persisted staging, no blind resends on unknown delivery outcomes.
- PostgreSQL repository gains internal, server-only personal scope enumeration and validated original scanner. `server/main.mjs` composes the coordinator only behind explicit PostgreSQL/relay/key/recovery flags; it performs a per-workspace table preflight before listening and remains disabled by default. Configuration is not activated in production and will refuse to start on unreconciled schemas.
- Upload form in `public/app.js` displays queued Telegram count and locally saved sync-pending count; no separate upload form or user-side Telegram operation is required.
- Disposable isolated PostgreSQL 18.7 tests exercise actual personal upload HTTP route→queued→worker→verified Telegram ciphertext receipt and a crash between local photo save and staging, recovered via scanner, without losing the source original.

## Release decision

Hold PR #161 as Draft. No live server original removed. Backfill, schema/backup/restore/key recovery, real Telegram acceptance and reviewed independent off-host copy are still mandatory release gates.

## Continued — immediate viewing and bounded temporary cache (#159)

- Identified existing fast gallery path: independently fetched local WebP thumbnails, progressive viewer with immediate preview, decoded object URL cache, and adjacent original prefetch. Cold original reads from Telegram (especially MP4 Range) were uncached in optional My Space ledger.
- Added `server/personal-original-read-cache.mjs` as one shared process-only 32 MiB / six-entry / 90-second TTL cache with at most three distinct inflight reads, duplicate-request coalescing, fresh confirmed receipt identity checks before/after use, original SHA verification, copy-on-return and strict cross-workspace isolation. It does **not** participate in confirmation, backup, migration or deletion; these continue to contact the remote source independently.
- Wired the shared viewing cache only through the optional `createPersonalMediaCoordinator` server route. Process shutdown clears the cache. Telegram original files are never written to server persistent storage by this cache.
- Browser photo viewer now keeps decoded object URLs for up to 90 seconds, prioritizes next photo during adjacent prefetch and respects Save-Data before prefetching full originals. The immediate WebP preview and existing hard cache bounds are unchanged.
- Synthetic tests cover cache hits/coalescing, receipt substitution, TTL, LRU eviction, corruption, per-user same-SHA isolation, and concurrency rejection. Disposable PG 18.7 HTTP regression exercises repeated original reads without new relay downloads, two different video Range requests served after one Telegram fetch, wrong-workspace rejection, unauthed rejection and corrupt source rejection after RAM eviction.
- First uncached Telegram read remains network-dependent. This is not a real-device latency benchmark; no production-performance or instant video-start claim. Production feature remains disabled pending independent encrypted off-host backup/restore, key recovery, schema migration and reviewed rollout.

## Exact verification — performance slice, 2026-12-25

- `node --test test/personal-original-read-cache.test.mjs`: 7 PASS, 0 FAIL.
- `npm run check`: PASS.
- `npm test`: 146 PASS, 0 FAIL, 2 SKIP.
- `npm run check:public`: PASS.
- `npm run test:browser`: 46 PASS, 0 FAIL (Playwright Chromium).
- Disposable isolated PostgreSQL 18.7: 15 PASS, 0 FAIL, 1 SKIP; includes remote-only personal image repeat-read cache, cross-scope controls and two video Range requests served from one synthetic Telegram read.
- `git diff --check`: PASS. No real Telegram transport or production latency benchmark was performed.

## Merge preparation — current main integration (2026-12-25)

- Owner requested finish and merge PR #161 on 2026-12-25. Earlier PR head `e8a5c2c` exact GitHub-hosted CI #269 completed SUCCESS.
- Reconciled current `origin/main` at `20ff221` (#160 mobile navigation/controls) into the same bounded feature branch. Git merge reported no conflicts; the original My Space upload route, encrypted opt-in transport, video/photo RAM cache, and main's new responsive UI are preserved.
- **Release mode remains `PERSONAL_MEDIA_AUTOSYNC=0` by default.** Do not confuse PR merge with live Telegram acceptance. No PostgreSQL ledger migration, private key provisioning, media deletion, production deploy, or real Telegram write is authorized by this code merge. Issue #159 remains open for backup/restore, key recovery, real-device latency acceptance, and the controlled live cutover.
- Post-main-sync GitHub CI, browser/regression tests and code review must succeed on the exact new head before merge. If checks fail, do not mark as release-ready or activate the feature.
