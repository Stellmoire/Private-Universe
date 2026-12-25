# Deployment and trust boundary

## Separate runtime
Deploy the reviewed source on an independent runtime with Node 22.x, a non-root service account, private persistent storage and a dedicated HTTPS reverse proxy. No CI runner is a production host. Configure environment variables privately, outside the checkout. The service binds to 127.0.0.1. Reverse proxy must preserve the application's exact public origin, enforce TLS, limit request bodies to 16 MiB (plus ordinary HTTP headers), apply request/rate limits, and never log authentication headers, cookies, initData or request bodies. Do not mount another application's databases, code or secrets.

- TELEGRAM_BOT_ID: numeric ID of the intended bot; no bot token needed.
- AUTHOR_ID: real Telegram user ID of the single author; not a fictional character ID.
- READER_IDS: comma-separated explicit allowlist; omit for author-only when public reading is disabled.
- PUBLIC_READERS: strict `0` (default, allowlist only) or `1` (any server-verified Telegram identity is a reader, never an archive author). Enable only after operator review of published dossiers, unrestricted media/chats and proxy rate limits/capacity; existing personal-workspace admission and media quotas remain in effect. Public mode additionally enforces process-local token buckets: API 600 burst / 20 requests per second, 48 concurrent globally; per verified user 240 burst / 4 per second, 12 concurrent; session attempts 120 burst / 2 per second, 12 concurrent globally, and verified session creation 6 burst / 1 per 30 seconds, 2 concurrent per user. Bounded identity maps (4096 entries each), no forwarded IP trust. Overload returns 429 with Retry-After; counters reset on restart. This is a bounded single-instance overload guard, not distributed DDoS mitigation. Roll back by setting `0` and restarting; roles are re-evaluated for existing sessions. Do not remove private album/chat flags or publish draft dossiers automatically.
- VELOUR_COAUTHOR_GRANTS: optional runtime-only JSON object mapping verified Telegram ID strings to arrays of positive canonical phone IDs; default `{}`. A grant requires existing reader admission (allowlist or public reader mode), never promotes the canonical role. Permits gallery, albums, appearance, dossier, text apps, Chronicle, Still and existing conversations for those phones, including restricted content. In shared conversations only the granted phone can send, edit its own messages or react as itself; new shared conversations remain owner-only. Still grants private author visibility only to posts owned by the granted phone. No global storage, phone creation or access administration. Verify the target identity and phone before editing the private runtime environment file. Do not commit real IDs. Apply or revoke by recreating the app with the revised environment; check /api/me and both allowed and denied phone routes with the intended user. Ordinary publication/restriction flags are unchanged. Roll back with `{}` and recreate; never substitute AUTHOR_ID.
- APP_ORIGIN: exact HTTPS origin, no trailing slash.
- DATA_DIR: dedicated absolute directory outside the repository. Set filesystem ownership to the runtime service account. SQLite holds both media and metadata in this first slice. Keep backups private.
- PORT: loopback port (default 8780).

Example placeholders in .env.example are not working values. Load environment using the service manager. No development authentication bypass is implemented. Only the production Telegram Ed25519 public key is accepted by the runtime. Missing signatures (including older clients), invalid bot IDs, expired signatures and unknown user IDs fail closed while public reading is disabled; an unverified or malformed identity always fails closed. Auth payloads are valid for at most five minutes with a 30-second future skew; signed data is used only to establish an opaque session. Sessions expire after 12 hours and roles are rechecked every request. Session cookies are Secure, HttpOnly and SameSite=Strict; verify actual native WebView compatibility. Do not weaken verification to support incompatible clients.

## Storage
Manual uploads only. Image size max 16 MiB, decoded pixel/frame limits, strict raster format allowlist and generated WebP thumbnail. Originals remain byte-identical (including metadata); do not upload private metadata that should not be retained. Original and thumbnail reads require session and album access; there is no public file directory or arbitrary filesystem path. Restricted albums are author-only. No public media links or external data delivery. SQLite stores media BLOBs; this is a bounded first slice, not a claim of scalable multi-GB production throughput. Establish disk capacity, upload quotas, backup/restore and migration plan before broad use. For a consistent backup use SQLite's online backup facility or stop the service and copy the database after checkpoint, not a bare live database file. Verify restore and hashes in an isolated runtime.

## Telegram launch (operator step, not CI)
After deploying a reviewed build to its own HTTPS origin, configure a distinct named Mini App on the existing bot via BotFather. The main bot token stays in its existing private runtime. Use the named app deep link; do not replace an existing Mini App/menu or register another polling consumer. No connection to the bot or production changes are performed by this repository's CI. Verify actual signed initData from the intended bot, author and reader behavior, logout/revocation, denied unauthorized users and original/thumbnail views on Android. If signing fields are not present, stop and investigate; do not add a fallback to untrusted initDataUnsafe. Test the existing bot before and after registration and preserve rollback (remove only the new entry).

Telegram signature specification: https://core.telegram.org/bots/webapps#validating-data-for-third-party-use

## Public source boundary
No actual creative content, production media, real IDs, tokens, private repository checkout or runtime secrets in git or CI. The boundary check catches common forbidden paths and token patterns; it is not a substitute for review. PR workflows use synthetic data, least permissions, pinned actions and locked dependencies. Real HTTPS, backup/restore and client acceptance remain separate release gates.

## Gallery quota and backup

The runtime defaults to a 10 GiB logical media budget and 10 GiB minimum filesystem reserve. Configure `MEDIA_QUOTA_GIB` and `MIN_FREE_GIB` explicitly after capacity review. These limits guard image ingestion; SQLite overhead, WAL, backup space, other services and quotas at the filesystem level still require monitoring. Duplicate retries preserve existing dates; correct dates explicitly in the viewer. An optional story date and source date are separate from ingestion time. Failed files can be retried in the open album; after closing/restarting, reselect the files manually (idempotency prevents duplicates).

For a consistent private backup run `npm run backup` with `DATA_DIR` and a separate existing mode-0700 `BACKUP_DIR` outside the checkout and live data directory. The script uses SQLite online backup, removes sessions in the copy, validates database integrity, foreign keys, storage accounting and every original SHA-256. It creates a new private snapshot and never overwrites an existing one. Verify restore into a separate empty runtime; never restore over a live database. Transfer encrypted snapshots to a separately approved backup location only. This is a local backup mechanism, not a configured off-host backup service.

## Isolated container option

The included Dockerfile pins the Node 22 Debian image and installs only locked runtime dependencies. The allowlisted build context excludes runtime configuration and all data. The example Compose service runs as the non-root image user (UID 1000), with a read-only root filesystem, dropped capabilities, resource limits and a loopback-only host port. It binds inside its own container namespace, not to the public host interface. Configure a separate mode-0700 data directory owned by the service user, a private runtime env file outside the checkout, and set PU_DATA_DIR / PU_RUNTIME_ENV for Compose. Build and validate the reviewed commit using `docker compose -p private-universe -f compose.example.yaml config --quiet` and `docker compose -p private-universe -f compose.example.yaml build`. Only after capacity and HTTPS review start the isolated service; use a distinct HTTPS origin and a reviewed reverse proxy route. No production service, DNS, bot menu or polling changes are automatic.

Keep the archive and backup directories separate from other services. Do not mount Docker socket, host credentials or another application's files. Set a real verified bot ID and author ID privately; never enable a synthetic login bypass.


## Scoped Telegram storage relay (opt-in)

The default `MEDIA_STORAGE_MODE=local` still uses SQLite and does not contact Telegram. The shared-bot mirror mode `telegram-forum-mirror` requires a separate trusted relay. The archive runtime receives only `STORAGE_RELAY_KEY` (64 lowercase hexadecimal characters generated from 32 random bytes), `STORAGE_CHAT_ID`, and its existing `TELEGRAM_BOT_ID`. Never provide the main bot token or a bot media mount to this runtime. The relay uses the fixed private HTTP hostname velour-storage-relay:8082; no public port or reverse proxy. Separate internal app-to-relay network, and a distinct relay-to-API network; do not attach the archive directly to the Bot API network. Only these explicitly trusted services may join these networks. Do not rely on bearer authentication alone across an untrusted network.

Run the relay using the reviewed image with command `node server/storage-relay-main.mjs`, a non-root identity compatible with the dedicated Local Bot API media root, read-only root filesystem and media mount, dropped capabilities, no Docker socket, disabled or redacted logs, resource limits and a separate mode-0700 directory `RELAY_DATA_DIR` for its private SQLite journal. Use a protected operator-managed environment with the bot ID, scoped relay key, exact forum ID, `STORAGE_BOT_TOKEN` and `STORAGE_MEDIA_ROOT`. The latter must match the absolute path reported by the Local Bot API. This trusted relay, not the independent archive application, is the token holder. Do not expose its journal, environment or media mount to the archive.

The relay allows only identity check, stable device topic creation, exact-hash document upload to a registered topic and original retrieval using an exact confirmed receipt. No arbitrary Telegram method, recipient, path, file ID, polling or deletion endpoint. One operation at a time; requests and responses are bounded. The server verifies original bytes and maintains independent durable reservations; uncertain sends require operator reconciliation, not automatic repeat. Local originals are retained. The app and relay journals must be backed up together and identity checked. Before first activation, import existing confirmed topic bindings offline into the relay journal using a reviewed private snapshot and the same bot/forum identity; never register a thread supplied by the app as trusted. Do not activate if an existing receipt or ambiguous topic/send cannot be reconciled. The current relay is a candidate: live test/rollback, admission limits under load, operator reconciliation and backup/restore remain required. Do not call cloud logOut or migrate an existing polling identity until the coordinated operational gates are satisfied.


### Initial confirmed topic import

With mirror mode disabled and the relay stopped, take a verified private archive backup using the documented backup procedure. Use a separate offline runtime with no network, the snapshot file mounted read-only and the new private relay journal directory writable. Execute `node server/storage-relay-import.mjs` with `RELAY_IMPORT_CONFIRM=verified-offline-snapshot`, `RELAY_IMPORT_SNAPSHOT` (absolute snapshot SQLite path), `RELAY_DATA_DIR` (separate existing mode-0700 directory owned by the operator's relay UID), and matching `TELEGRAM_BOT_ID` and `STORAGE_CHAT_ID`. Ensure the snapshot is accessible to this UID without exposing the source runtime. No bot token or relay key is needed for this operation. Do not copy the full archive database to the relay's data directory. Back up the independent journal privately after import.

This command copies only confirmed device-to-topic bindings, preserving IDs and names. It is idempotent for identical mappings, refuses identity mismatches, unresolved or orphan topics, conflicting destination rows and **any** nonempty media receipt journal. It does not reconcile receipts from an already activated mirror. Keep existing services and journals intact if import refuses; investigate offline. Output is counts only, no identifiers or actual names. No network or new Telegram topics. Verify the destination's ownership, exact imported count and identity before activation; take a new snapshot and rerun if the source changes before cutover.


### Temporary cloud bridge

While the shared bot is still using the hosted Telegram API, the trusted relay may explicitly set `STORAGE_RELAY_TRANSPORT=cloud`. Default remains `local`; no automatic fallback or cloud logout. The cloud relay needs HTTPS egress to the fixed Telegram API host, no Local Bot API media mount, and no direct network link from the archive to the bot API. Limit is 20 MiB per original; the archive learns the verified relay limit at startup and defers larger originals before reservation. All normal identity, receipt, exact SHA-256 readback, topic and deduplication checks remain required. Revisit private-forum membership before transferring actual originals, since forum membership is separate from application album permissions. Retain the local originals. Stop the cloud relay and coordinate all same-token clients before switching the shared bot to local mode. Restart the archive to refresh the negotiated limit after an operator-controlled change. This bridge does not accept or test files larger than 20 MiB and is not Local Bot API acceptance.

### Bounded MP4 support
Frames accepts nonfragmented MP4 with one H.264/yuv420p video stream and optional AAC audio, max 16 MiB, 60 seconds, 1920 pixels per edge, 1920×1080 total pixels, 60 fps. Original bytes and generated WebP poster are stored through the existing dedup/quota/backup path. Server probes and decodes the first frame with FFmpeg/ffprobe in a private temporary directory, bounded subprocess timeout, memory allocation, single parser concurrency and restricted input format/protocols. This is format/metadata/first-frame validation, not a full-file decode guarantee. Docker installs the supported Debian FFmpeg package; non-container operators must install and verify both tools before enabling video. No change to live proxy size limits. Playback uses same-origin authenticated GET with single byte ranges; every range is ACL checked. Actual Android WebView playback and storage relay receipt/backup acceptance require isolated operator testing. No automatic migration or network access from media parsing.

## Personal workspaces (My Space)

Every already-authorized real user may enter My Space. Authentication and revocation remain in the canonical session database. The `/api/personal/` API resolves a separate SQLite store from the authenticated identity; its local author capability never authorizes writes to the canonical archive or other users' stores. No cross-workspace media references, actual messages to real people, AI replies or changes to canonical story data. The local workspace has one self phone, up to 20 original-character phones, the common launcher and existing archive apps. It uses a 512 MiB media quota per workspace and the configured filesystem reserve; at most 32 workspaces are admitted. No personal Telegram outbox or relay. Layout choices remain local to the browser and are keyed by workspace and phone. Future custom themes and interaction with canon require separate scoped designs.

`npm run backup` now copies and verifies each private workspace database under `personal/<identity-digest>/archive.sqlite` in the same snapshot directory, with independent integrity/hash checks. Preserve the entire snapshot tree, not only the canonical SQLite file, in all backup/restore and release rollback procedures. Each database is captured consistently; snapshots are not one atomic transaction across workspaces. This directory layout is private runtime data; do not expose identity digests, content or paths in logs/public artifacts. Verify restoration in an isolated runtime, including that different users resolve only their own restored workspace. Separate live deployment/acceptance is required.

## PostgreSQL migration preparation (offline only)

The migration bundle exporter is a preparation tool, not a live PostgreSQL backend. Use a complete, verified, closed `npm run backup` snapshot, including all personal workspaces and locally restored originals. Quiesce writes across all spaces for a final cutover snapshot; live backup snapshots are not one atomic transaction across spaces. Keep the separate relay journal and its identity independently backed up. Do not copy real data to GitHub or CI.

Set `MIGRATION_EXPORT_CONFIRM=verified-offline-snapshot`, `MIGRATION_SNAPSHOT_DIR` to the canonical absolute path of the private snapshot directory, and `MIGRATION_BUNDLE_DIR` to a separate existing mode-0700 operator-owned directory outside the checkout and snapshot. Run `npm run migration:export`. The output is a new private bundle, never an overwrite. Each workspace has independent typed JSONL tables, source schema evidence, row counts, sequence/rowid metadata and hashes; original and thumbnail bytes are separate objects with readback SHA-256. No session credentials are exported. Unknown tables, unexpected binary metadata, incomplete originals, unsafe paths and inconsistent counts fail closed. Keep the source backup intact. No PostgreSQL connection or production activation occurs.

### PostgreSQL offline import candidate

The migration includes a static PostgreSQL 18 schema, an offline importer and an explicitly selected native runtime. Use only a newly provisioned dedicated database named `velour` (never a shared Diamond database), with an operator-selected restricted database owner, no privileged role attributes, private connectivity and no existing application schemas or tables. Do not put database credentials in source, shell history, public CI, or logs.

The importer takes `MIGRATION_BUNDLE_ROOT` pointing to the verified private bundle, explicit private Unix-socket connection configuration (`PGHOST`, `PGPORT`, `PGDATABASE=velour`, `PGUSER`, protected `PGPASSWORD_FILE` owned by the runtime UID), `MIGRATION_MEDIA_ROOT` pointing to an empty dedicated operator-owned mode-0700 directory outside the backup, bundle and checkout, and `MIGRATION_IMPORT_CONFIRM=empty-dedicated-velour`. Run `npm run migration:import` only in an isolated rehearsal environment until all release gates are satisfied. It imports with a single transaction, static allowlisted table definitions, per-workspace schemas, deferred foreign keys, verified typed values, explicit sequence initialization, and external media descriptors; it does not execute SQL from the bundle. Keep the bundle's media files private and unchanged. Each workspace has separate original and thumbnail objects; the importer copies them into the independent media root with immutable publication and hash/size readback. A failed SQL transaction may leave private unreferenced staging files: preserve the source and use a new empty staging root on retry. Do not mount any staging root into the running application until cutover acceptance. Import bounds are 64 MiB per metadata table file and 100 MiB per media object; larger datasets require an explicitly tested streaming importer. Hashes detect corruption, not authenticity of an untrusted bundle.

`npm run test:postgres` runs offline validation tests; the live synthetic integration case additionally requires `VELOUR_PG_FIXTURE=disposable` and an explicitly prepared empty dedicated fixture database with a restricted owner. The local operator can run the complete synthetic suite using `bash scripts/test-postgres-fixture.sh`. It starts the digest-pinned PostgreSQL 18.7 image with no network or published ports and a private temporary Unix socket, initializes a restricted test owner, runs the fixture, and removes only that disposable container. Never reuse that test authentication configuration in production. That case must pass before accepting the importer. The native repository, external-object storage and synthetic recovery are tested separately. Live relay consistency, private production data rehearsal, and cutover/rollback acceptance remain mandatory. Do not switch a running deployment before those gates.

### Isolated PostgreSQL runtime rehearsal (not a production release)

SQLite is still the default backend. The isolated PostgreSQL rehearsal adapter can
be selected with `VELOUR_DB_BACKEND=postgresql-rehearsal`, `NODE_ENV=test`,
`BIND_HOST=127.0.0.1`, `VELOUR_REHEARSAL_CONFIRM=isolated-local-fixture`,
and local-only media storage mode. It requires the already imported dedicated
PostgreSQL 18 database named velour, a restricted user, a private operator-owned
Unix socket, and a separate existing private `VELOUR_MEDIA_ROOT`.
The adapter validates the workspace registry, exact expected table sets and
local media accounting before serving requests; this is not a full media
hash scan or backup proof. The health endpoint checks database connectivity.
The production Docker defaults still select SQLite. No live relay in rehearsal.

The existing synthetic test harness `bash scripts/test-postgres-fixture.sh`
exercises adapter startup and the native application repository. Independent
format-2 backup/restore is accepted on sequential disposable fixtures. Quarantine application remains unverified and is not enabled. Production-specific verification remains mandatory.

### Independent format-2 restore acceptance (synthetic only)

Use the existing networkless single-container fixture twice, sequentially,
retaining only the synthetic backup between runs. On a non-production development
host as its normal non-root operator:

```bash
export VELOUR_SERIAL_RESTORE_ROOT=$(mktemp -d "${TMPDIR:-/tmp}/vu-restore-fixture-XXXXXXXX")
VELOUR_SERIAL_RESTORE_PHASE=source bash scripts/test-postgres-fixture.sh
VELOUR_SERIAL_RESTORE_PHASE=restore bash scripts/test-postgres-fixture.sh
```

The first invocation creates and verifies a native backup, then stops the
disposable fixture. The second restores to a fresh empty fixture, compares
all metadata and media bytes and sequence state through native re-export,
and checks repository initialization and health. Do not pass real data.
The synthetic private backup directory is retained for inspection.
The optional separate operator-provisioned fixture route is still supported.
Never use a real or shared database. The test fixture uses isolated local
trust and is not a production authentication configuration.

### Explicit production-capable PostgreSQL runtime

The default remains SQLite. Only after independent operator acceptance of the
actual private cutover, select `VELOUR_DB_BACKEND=postgresql` with
`NODE_ENV=production` and `VELOUR_CUTOVER_CONFIRM=verified-dedicated-cutover`.
Keep the existing HTTPS origin, bot identity, allowlist, relay identity and
container resource limits unchanged. Provision **a dedicated Velour-only
PostgreSQL 18 instance** with a restricted database owner, no privileged role
attributes, SCRAM password authentication and only a private Unix socket
(no TCP listener or published database port). Do not use any existing shared
PostgreSQL instance or Diamond credentials. Use the same non-root service UID
for the private socket mount; the app must not mount the PostgreSQL data files.
Supply `PGDATABASE=velour`, `PGUSER` (the dedicated restricted owner),
`PGHOST` (canonical private socket directory), `PGPORT=5432`, and
`PGPASSWORD_FILE` (private operator-provisioned 0400/0600 file, readable only
by the service UID, mounted read-only). Ambient passwords, connection URLs,
service files and TCP hosts are rejected by the runtime.
The separate private `VELOUR_MEDIA_ROOT` holds immutable objects. Keep the
old SQLite DATA_DIR intact and outside the media root. Startup verifies role,
schema registry and accounting; health checks connectivity. No automatic
fallback to SQLite.

### Cutover and rollback gates

1. Confirm exact reviewed main revision and passing CI. Review capacity for
   separate PostgreSQL data, media, backups and retained SQLite.
2. Quiesce Velour writers and its archive worker; preserve the relay journal
   independently and verify no in-flight storage operation. Do not stop or
   reconfigure the shared bot, Diamond or unrelated services.
3. Produce a complete verified SQLite backup, including personal workspaces,
   and export a private bundle. Provision the dedicated empty target using
   approved operator procedure. Import into the new database and empty media
   root. Compare counts and exact hashes to the source; retain SQLite and bundle.
4. With the new app still offline, create a native backup using
   `VELOUR_BACKUP_CONFIRM=velour-offline-maintenance npm run backup:postgres`,
   the same protected connection settings, `VELOUR_MEDIA_ROOT` and separate
   private `BACKUP_DIR`. Test restoration in a separate private target.
   Verify source/target integrity, reader/author separation, real native
   client, and relay identity/receipts. No automatic quarantine application.
5. Start only the reviewed candidate with the explicit PostgreSQL backend
   and existing scoped configuration. Verify health, authenticated access,
   media and service logs before admitting ordinary writes. Preserve rollback
   container and all old data. Never run two active Velour writers.
6. Rollback to the old SQLite service is safe only before accepting writes
   to PostgreSQL. After new writes, preserve PostgreSQL and media and restore
   the verified native backup or use an explicitly tested reverse migration;
   never silently discard those writes. Keep the relay journal and unresolved
   receipt state consistent throughout. Do not delete the previous archive.

Native backup is offline and excludes sessions; quarantine apply remains a
separate unaccepted operator feature, never invoked by the application.
Production SCRAM/authentication, deployment mounts and live relay acceptance
have not been established by the synthetic test suite.

### Text-first apps schema upgrade (#114)

This release adds `text_records` and an identity sequence to **every registered canonical and personal schema**. The previous runtime rejects the new table set, and the new runtime rejects an unupgraded table set. Do not deploy the image alone.

1. With the previous release, stop Velour and all database-writing workers, take a native logical backup, independently verify restoration and record exact counts and image/DB identities. Keep the existing private media intact.
2. Use the reviewed new image in the existing dedicated offline maintenance environment (same private socket, protected password file, unprivileged Velour database role). Set `VELOUR_TEXT_UPGRADE_CONFIRM=velour-offline-maintenance` and `VELOUR_TEXT_UPGRADE_MODE=check`; execute `node server/postgres-text-upgrade.mjs`. Inspect the aggregate counts; no schema changes occur in check mode.
3. After separate operator approval of the backup and migration, repeat with `VELOUR_TEXT_UPGRADE_MODE=apply`. The exclusive transaction adds only the new empty table, FK, index and identity sequence in all existing workspaces. Any unexpected layout or other live database client causes rejection; mixed migration state is rejected. Fresh installs and new personal workspaces already include the table.
4. Verify check reports zero pending, then start the exact tested image. Verify authenticated author/reader and personal access, dated record CRUD and Chronicle; verify a new native backup and isolated restore including text records.
5. Rollback before enabling writes requires restoring the verified prior backup/schema with the previous image. Do not drop populated text tables to roll back after writes; preserve new records in a verified native backup and use a separately reviewed recovery plan. Previous-format verified backups without text records are imported with an empty new table and fresh identity.

No live database command is run by CI. This procedure is a separate operator-approved operation, not a startup migration.

### Walnut theme upgrade (#155)

The new independent theme uses the existing phone theme fields. Before deploying
to an existing PostgreSQL archive, stop all Velour writers, take a fresh native
backup and independently verify restoration. Run the reviewed new image with the
existing dedicated offline maintenance connection settings and
`VELOUR_WALNUT_UPGRADE_CONFIRM=velour-offline-maintenance`,
`VELOUR_WALNUT_UPGRADE_MODE=check`, command `node server/postgres-walnut-upgrade.mjs`.
After operator approval, repeat with mode `apply`, then `check` (pending zero).
The exclusive transaction changes only the validated dated-theme constraint in
each registered workspace. Unknown or mixed constraints fail closed. Existing
rows/media are unchanged. Verify the upgraded archive, then start the reviewed
image. Do not select the new theme before deployment; older clients do not
recognize it. Preserve a verified pre-upgrade backup and do not silently discard
new writes during rollback. Assign the theme through the authorized appearance UI;
private wallpapers and real phone identities never enter public git.

### Telegram-primary originals (staged, not enabled by default)

The canonical PostgreSQL gallery has an opt-in `MEDIA_ORIGINAL_RETENTION=telegram-primary` setting. It requires `VELOUR_DB_BACKEND=postgresql` and `MEDIA_STORAGE_MODE=telegram-forum-mirror`; any other combination fails closed at startup. The default is `keep-local`. This setting has **not** been activated in production and is unsafe to enable until the separate independent off-host recovery and remote-aware backup/restore gates are accepted under #16/#102.

When enabled, the canonical storage worker first confirms an exact matching receipt in the configured private Telegram forum and performs a **fresh** remote SHA-256/size readback. Only then does a serial PostgreSQL transaction mark the original `remote` and deduct original bytes from local quota. After commit, the worker verifies and unlinks the exact private original; the WebP thumbnail, receipt, album metadata and ACL stay server-side. If the relay or readback is unavailable, the original stays local. A startup recovery pass removes verified local residuals from previously committed remote-only records. The HTTP gallery continues to retrieve authenticated remote originals and video ranges via the trusted relay. Switching to `local` is refused while remote-only originals exist; restore the originals with verified hashes before rollback.

**Do not enable on live data yet:** the remote-aware PostgreSQL backup/restore flow now supports private relay rehydration in isolated synthetic tests, but real private-forum readback, independently protected off-host copies and complete live rollback have not yet been accepted. Telegram is not a guaranteed permanent backup, and the forum's access model does not inherit the Mini App's private-album ACL. Maintain independent recovery copies before activating, verify backup/restore with remote-only fixtures, and perform real-client gallery/video acceptance plus live rollback verification. My Space remains strictly local, with no personal Telegram relay or storage outbox; enabling canonical retention does not affect it. Existing media must not be deleted through an ad hoc shell command.

#### Offline backup and restore with Telegram-only originals (release candidate)

When a canonical PostgreSQL original is marked `remote`, a normal offline `npm run backup:postgres` **fails closed** unless an explicitly approved private relay readback has been configured. For the trusted offline operator only, set `VELOUR_BACKUP_CONFIRM=velour-offline-maintenance`, `VELOUR_BACKUP_REMOTE_CONFIRM=verified-private-relay-readback`, `MEDIA_STORAGE_MODE=telegram-forum-mirror` and the existing private `STORAGE_RELAY_KEY`, `STORAGE_CHAT_ID`, `TELEGRAM_BOT_ID` alongside the dedicated PostgreSQL socket/password and private media/backup directories. The fixed internal relay must be reachable and its bot/forum identity must match. Stop application writers first, while keeping only the trusted read-only relay transport available for original retrieval. Never put tokens, real forum IDs or file paths in source, shell history, CI or logs.

The snapshot verifies matching confirmed receipts, fetches each missing original from Telegram through the bounded relay, verifies SHA-256 and exact length, and writes a complete private format-2 backup with **local** original descriptors and recomputed local storage accounting. It does not change the live PostgreSQL state. With no relay, a missing receipt, a hash mismatch or an interrupted transfer it cannot report success. The snapshot root manifest is written last; incomplete staging directories are not valid backups. Keep both database metadata and all original bytes together, and transfer encrypted backup snapshots off-host according to the private operator policy. Telegram alone is not an independent backup.

Restore with the existing isolated, empty PostgreSQL 18 importer into a separate private media root with enough space for **all** originals. The restored archive deliberately starts with local copies, even if the source was Telegram-only. Verify row counts, foreign keys, original digests, isolation and actual image/video reads before switching runtime. A return to `MEDIA_STORAGE_MODE=local` is safe only after the remote-only source metadata is fully restored to local. This feature is not permission for production deletion; a real private Telegram relay acceptance, full remote-only restore, separately preserved recovery copy and operator-approved cutover remain release gates. My Space originals continue to be local.
