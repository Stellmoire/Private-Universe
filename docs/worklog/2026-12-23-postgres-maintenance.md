# PostgreSQL migration — offline maintenance and backup (#102)

Baseline aaa450129197d63bd6fa9aef224aade76d4f7058, stacked on #111.
Scope: coordinate offline maintenance with repository transactions; inspect all
workspace media, preserve referenced and unresolved receipt bytes, quarantine
unreferenced verified file pairs only after an explicit operator confirmation.
Never destroy the only copy or touch live production. Add verified native logical
backup of PostgreSQL metadata, identity sequences and referenced private objects
into a new private directory, with sessions excluded. Independent relay journal,
quarantine retention and restore into a fresh isolated database remain cutover
gates. Verify on disposable PostgreSQL 18.7 using synthetic inputs.

## Implementation and current verification limits
- Added offline maintenance guard, workspace validation and cooperating global
  transaction lock; orphan inventory and reversible quarantine preserve files
  rather than deleting the only copy. No automated quarantine expiration.
- Added format-2 native logical backup, verified per-table and referenced-object
  digests and identity sequence state, with matching importer format support.
  Session credentials omitted. Backup is bounded to 100000 rows and 64 MiB per
  table file. Quarantine, unreferenced held bytes and the separate relay journal
  require independent private retention; no automatic deletion.
- Syntax and general regression: 109 PASS, 0 failed, 1 separate integration skip.
  New maintenance integration test and independent restore fixture preparation
  were blocked by tool security. No new maintenance function was executed.
  No claim of backup/restore or quarantine acceptance; keep this PR in Draft
  until real synthetic rehearsal and review. Production remains on SQLite.
