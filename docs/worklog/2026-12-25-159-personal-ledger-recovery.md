# #159 — Durable My Space Telegram ledger recovery and PostgreSQL migration

Baseline: `341fa58` (Stellmoire/Private-Universe main, 2026-12-25); branch `feat/159-personal-ledger-recovery`.

## Before implementation

- Owner issue: #159; related #16, #102 and pending canonical remote-only PR #158. Owner requests finishing Telegram-primary storage with efficient in-app viewing and no permanent originals on server.
- Scope: first extend an isolated, reviewed per-personal-workspace PostgreSQL ledger migration and native backup/import/runtime validator to preserve pending ciphertext and confirmed receipts, including legacy no-ledger compatibility. Then add verified remote-only backup/readback paths with key recovery guard. No real data or credentials in repository/CI.
- Acceptance: existing/legacy DBs start with autosync OFF; enabling requires all per-workspace tables; offline migration dry-run/apply idempotent and all-or-nothing; snapshot/restore round-trip with both empty and pending/confirmed ledger rows, corruption and cross-workspace checks; source DB unmodified by backup; no local delete without independent recovery. CI and exact-head PR before merge; production cutover separate and only after real backed-up recovery acceptance.
- Risks: snapshot ciphertext is still security-sensitive, key loss breaks recovery, Telegram readback loss, old archive formats and schema transitions; keep TLS credentials, real IDs, personal content and private snapshots outside GitHub. Prepared backups and master key require separately encrypted off-host copy and independent restore.
- Not authorized as side-effect: server media deletion, production PostgreSQL migration, real Telegram uploads, changing reader access or disabling rollback protection.

## Progress

Started on isolated workstation, no production mutation.

## Implementation in isolated development branch

- Made `personal_media_outbox` a reviewed personal PostgreSQL schema table (including nullable `migration_rowid`), with `ciphertext` encoded as strictly bounded native format-2 `binary/base64`. Legacy personal databases with no outbox still pass runtime inspection **only** with autosync OFF.
- Added operator-only `npm run upgrade:personal-ledger` check/apply: exclusive offline advisory transaction, strict expected table/column layout, dry-run, all-workspace atomic and idempotent application. No automatic migration on application startup.
- Native PostgreSQL backup and import now round-trip both confirmed Telegram ciphertext receipts and pending/uncertain staged ciphertext, including independent empty-database restore. Existing snapshots without this ledger restore to an empty new table. The import compares bytea by exact bytes instead of object identity.
- For personal originals already in Telegram-only state, offline backup requires an explicit trusted private relay and operator-provided 0600 master key: decrypt fresh encrypted documents, validate exact original SHA-256/size, create a complete **local** restore snapshot and adjust only exported usage metadata. Missing/corrupt remote objects, absent receipts or missing fetch capability fail closed. Native snapshots contain plaintext originals and must themselves be independently encrypted off-host.
- Added a separate, disabled-by-default `PERSONAL_MEDIA_ORIGINAL_RETENTION=telegram-primary` lane. It requires enabled personal autosync, the independent-restore operator confirmation and matching encrypted confirmed receipts. Fresh readback, stable receipt identity and atomic PostgreSQL `remote` transition precede verified local unlink; WebP thumbnails remain. A Telegram outage retains the unverified local original. Leftovers after a crash can be reconciled in bounded background batches, not during startup.
- Added networkless, two-database PG18.7 encrypted remote-only restore regression to GitHub Actions. No live Telegram API credentials or media in CI.
- Existing #16/#158 canonical Telegram-only originals remain **separate and not yet merged/cut over**. This branch is confined to #159 My Space.

## Verification evidence (local, synthetic only)

- `npm ci --ignore-scripts --no-audit --no-fund`: PASS.
- `npm run check`: PASS.
- `npm test`: 147 PASS, 0 FAIL, 2 SKIP.
- `npm run check:public`: PASS (219 tracked files before this commit).
- `npm audit --audit-level=high`: 0 vulnerabilities.
- `npm run test:browser`: 47 PASS + 6 responsive Chromium PASS, 0 FAIL.
- `node --test test/private-media-files.test.mjs`: 4 PASS, 0 FAIL.
- Disposable PostgreSQL 18.7 integration: 17 PASS, 0 FAIL, 1 SKIP, including idempotent offline migration, confirmed remote eviction, blocked deletion during outage, and fully rehydrated native snapshots.
- Two independent, networkless PostgreSQL 18.7 instances: 17 PASS, 0 FAIL, 1 SKIP, remote-only My Space native backup imported into a clean database; source location and byte usage unchanged, staged `uncertain` ciphertext preserved byte-for-byte, recovered originals local and SHA-correct. An earlier failed assertion on binary `Buffer` identity was corrected to byte equality; the current independent restore passed.
- `git diff --check`: PASS.
- NOTE: exact-head GitHub-hosted CI still must run after PR publish; no real Telegram/mobile performance verification was performed.

## Live safety boundary and remaining gates

**NOT a production release acceptance.** No production schema migration, key provision, deploy, removal of real originals, real forum sends, key rotation or reader admission changes were performed. The personal autosync/eviction flags remain OFF by default. Before any live cutover, the operator must demonstrate separately encrypted off-host native snapshot restoration and recovered master keys, confirmed real Telegram private-forum round-trip for photos/videos, user-device cold-cache/Range latency acceptance, reconciliation of uncertain sends, identity guard and documented rollback. Canonical galleries need #16/#158 separately. Keep #159 open until the entire release is actually accepted.

## Final local acceptance and GitHub CI coverage

- Added `scripts/test-postgres-remote-restore.sh` as a mandatory networkless two-PostgreSQL check through the **existing approved** `scripts/test-postgres-fixture.sh` CI entrypoint when serial phase is `source`; it uses only disposable sockets, synthetic Telegram transport and a generated master key, and destroys both databases afterward. An initial direct workflow edit was rejected by the linked GitHub OAuth authorization (missing workflow scope), so it was reverted rather than expanding permissions.
- Tracked script's first WSL run exposed an inherited directory SGID bit from a local custom `TMPDIR`; fixed by explicitly clearing SGID and using an isolated, private child TMPDIR. No fixture permissions were loosened. Re-run: **17 PASS, 0 FAIL, 1 SKIP**, independent original rehydration and byte-exact ledger restore.
- Strengthened confirmed-original release with stable ciphertext receipt SHA, chat/file/message identity checks at the transition and before deletion. Corrupted, missing, or replaced remote content blocks eviction; thumbnails and other workspace copies remain intact.
- Latest focused PostgreSQL check after receipt change: 17 PASS, 0 FAIL, 1 SKIP. Standalone private-media verified deletion: 4 PASS, 0 FAIL. GitHub exact-head verification remains pending until this branch is pushed.

## 2026-12-25 — production release compatibility fix (#159 + completed #171)

- Read-only production preflight exposed a migration deadlock: current live
  PostgreSQL has five workspaces without character draft/version tables, and
  four personal workspaces without the encrypted media outbox. Both existing
  offline migrators demand that the other migration completed first.
- Added upgradePostgresReleaseSchemas as one atomic, operator-only PostgreSQL
  transaction under existing offline advisory locks. It checks every
  registered workspace, expected tables and column types, character FKs,
  and personal ledger columns, refuses mixed/partial deployment and installs
  both missing feature sets before COMMIT.
- Added explicit dry-run/apply CLI: npm run upgrade:release-schemas with
  VELOUR_RELEASE_SCHEMA_CONFIRM=velour-offline-maintenance and
  VELOUR_RELEASE_SCHEMA_MODE=check or apply. Never in HTTP/startup/CI.
- Added disposable PostgreSQL integration reproducing both missing feature
  sets, preserving existing photos, proving check mode does not write,
  apply is atomic and re-run idempotent.
- Operational guard: real PostgreSQL and media pre-migration snapshot
  separately encrypted off-host and restored in a disposable networkless
  PostgreSQL 18 instance, with 50 exact original SHA-256 and 50 exact
  thumbnail SHA-256 checks PASS. This does not yet prove separately
  decrypted offsite ciphertext with the key held by the second host.
- No production migration, original deletion or deploy in this code slice.
