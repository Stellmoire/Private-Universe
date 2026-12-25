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
