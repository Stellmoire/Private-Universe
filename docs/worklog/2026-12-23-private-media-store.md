# PostgreSQL migration — private media object store (#102)

Baseline: 1c282e0586bdf6f4a7b41a78ef2f4ed7a1bc39fe, stacked on #104.
Branch: fix/102-private-media-store.

## Scope before implementation
- Implement independent private file storage for originals and thumbnails, using the exact hash-addressed layout and metadata expected by the PostgreSQL importer. No public media paths; server authorization remains mandatory before reads.
- Immutable publication, no overwrites, exclusive temporary files and fsync, readback hash/size checks, verified existing objects, canonical/private workspace separation, safe paths and bounded reads. Never automatically delete originals; failed writes can leave inaccessible staging objects.
- Connect the offline PostgreSQL import to a separate private media root, not the snapshot itself. Require explicit empty staging destination and keep it untouched by automatic destructive rollback; failed import requires a fresh staging directory, source remains intact.
- Test corruption, symlinks, per-workspace isolation, duplicate publication, integrity and range bounds with synthetic data; run real networkless PostgreSQL fixture with media staging. Runtime app remains SQLite until async store port and acceptance. No Diamond, production, bot or relay changes.

## Implementation and verification
- Private immutable media file store: scope-derived paths, explicit bounds, exclusive temporary writes, no-replace atomic publication, fsync, integrity checks, verified range reads. Existing bytes never silently replaced. No public media routing or automatic GC.
- Offline importer requires a separate empty media root, stages originals and thumbs, verifies resulting descriptors and exact entries before committing PostgreSQL. Rejected import leaves private staging only, source is unchanged. No live backend switch.
- Local dedicated object-store tests 3/3 PASS. PostgreSQL 18.7 networkless synthetic integration 3/3 PASS including independent media bytes, workspace separation, receipts and rollback. Syntax PASS. Existing hosted CI workflow was not edited (credential lacks workflow scope); independent fixture remains executable locally.
