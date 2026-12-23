# Independent original export — #16

Adds an explicitly invoked offline export from a complete, verified canonical createBackup snapshot to an existing, separate, private operator-owned archive directory. The operator must supply genuinely independent, encrypted/protected storage; directory separation cannot establish this property. Never use a Telegram cache or the production DB directory as the archive. No personal workspace export is performed by this command; preserve existing full workspace backups independently.

Run in an isolated offline environment with the reviewed snapshot read-only, archive mounted writable, and no production data mount:
- ORIGINAL_EXPORT_CONFIRM=verified-offline-snapshot
- ORIGINAL_EXPORT_SNAPSHOT=absolute canonical path to snapshot-*/archive.sqlite
- ORIGINAL_ARCHIVE_DIR=absolute canonical path to the separate private archive
- node server/original-archive-export.mjs

Preflights a session-free snapshot with no SQLite sidecars, integrity and accounting checks, bounded original sizes and SHA-256. Files are named by hash, published without overwrite, verified on readback, and synced. Existing exact objects are reused. Corruption or unsafe paths fail closed; successfully exported files may remain after a partial failure and can be verified on rerun. No source bytes are removed. Restore uses the existing independent snapshot hydration path in backup.mjs. This command does not prove that the archive is offsite, does not encrypt data itself, does not authorize eviction, and does not migrate a bot identity.

Actual: all 89 unit/API tests passed on Node 22.22.1 in an isolated offline container, including 3 new export tests (idempotency, exact bytes and source unchanged, corrupted object/symlink, live/incomplete snapshot refusal). Syntax passed. Only generated synthetic data used.

Live readiness remains separate: approved forum, isolated relay configuration and eligible operator review, synthetic Telegram round trip, independent backup storage and verified restore, then a guarded migration/eviction procedure. A bounded cloud bridge can cover the present 16 MiB upload cap without a shared-bot Local Bot API migration, but no real transfer or configuration is authorized by this source change. No production services, bot tokens or real media changed.