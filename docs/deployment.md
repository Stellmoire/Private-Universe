# Deployment and trust boundary

## Separate runtime
Deploy the reviewed source on an independent runtime with Node 22.x, a non-root service account, private persistent storage and a dedicated HTTPS reverse proxy. No CI runner is a production host. Configure environment variables privately, outside the checkout. The service binds to 127.0.0.1. Reverse proxy must preserve the application's exact public origin, enforce TLS, limit request bodies to 16 MiB (plus ordinary HTTP headers), apply request/rate limits, and never log authentication headers, cookies, initData or request bodies. Do not mount another application's databases, code or secrets.

- TELEGRAM_BOT_ID: numeric ID of the intended bot; no bot token needed.
- AUTHOR_ID: real Telegram user ID of the single author; not a fictional character ID.
- READER_IDS: comma-separated explicit allowlist; omit for author-only when public reading is disabled.
- PUBLIC_READERS: strict `0` (default, allowlist only) or `1` (any server-verified Telegram identity is a reader, never an archive author). Enable only after operator review of published dossiers, unrestricted media/chats and proxy rate limits/capacity; existing personal-workspace admission and media quotas remain in effect. Public mode additionally enforces process-local token buckets: API 600 burst / 20 requests per second, 48 concurrent globally; per verified user 240 burst / 4 per second, 12 concurrent; session attempts 120 burst / 2 per second, 12 concurrent globally, and verified session creation 6 burst / 1 per 30 seconds, 2 concurrent per user. Bounded identity maps (4096 entries each), no forwarded IP trust. Overload returns 429 with Retry-After; counters reset on restart. This is a bounded single-instance overload guard, not distributed DDoS mitigation. Roll back by setting `0` and restarting; roles are re-evaluated for existing sessions. Do not remove private album/chat flags or publish draft dossiers automatically.
- VELOUR_COAUTHOR_GRANTS: optional runtime-only JSON object mapping verified Telegram ID strings to arrays of positive canonical phone IDs; default `{}`. A grant requires existing reader admission (allowlist or public reader mode), never promotes the canonical role. Permits gallery, albums, appearance, dossier, text apps, Chronicle, Still and existing conversations for those phones, including restricted content. In shared conversations only the granted phone can send, edit its own messages or react as itself; new shared conversations remain owner-only. Still grants private author visibility only to posts owned by the granted phone. No global storage, phone creation or access administration. Verify the target identity and phone before editing the private runtime environment file. Do not commit real IDs. Apply or revoke by recreating the app with the revised environment; check /api/me and both allowed and denied phone routes with the intended user. Ordinary publication/restriction flags are unchanged. Roll back with `{}` and recreate; never substitute AUTHOR_ID.
- VELOUR_WALLPAPER_PAIRS: optional private JSON object keyed by canonical phone ID, default `{}` (disabled). Each entry has `before`, `after` (ISO story dates, or `null` for the existing undated assignment) and `style` (`heart` or `broken`). Both versions must resolve to complete, different lock/home pairs under the viewer's existing ACL. This setting does not grant historical restricted media or change story dates. The switch is only on lock and home; a repeat press on the manually chosen version returns to the story default. Verify exact phone IDs, both dated/undated assignments, reader eligibility and intended publication privately before enabling; never commit live values. Recreate only the app using approved deployment procedures. Rollback: restore `{}` or the previous configuration; no data migration or photo deletion.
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
Frames accepts nonfragmented MP4 with one H.264/yuv420p video stream and optional AAC audio, **max 32 MiB at the application layer**, 60 seconds, 1920 pixels per edge, 1920×1080 total pixels, 60 fps. Images remain capped at 16 MiB. This larger video ceiling applies only when the currently verified Telegram storage relay can safely store and read that size. Original bytes and generated WebP poster are stored through the existing dedup/quota/backup path. Server probes and decodes the first frame with FFmpeg/ffprobe in a private temporary directory, bounded subprocess timeout, memory allocation, single parser concurrency and restricted input format/protocols. This is format/metadata/first-frame validation, not a full-file decode guarantee. Docker installs the supported Debian FFmpeg package; non-container operators must install and verify both tools before enabling video. The upload route and authenticated /api/storage response now negotiate the active relay's bound, reserving 512 bytes for My Space authenticated ciphertext envelope overhead. The browser displays the negotiated limit. While the relay still uses Cloud Bot API, files above its 20 MiB readback bound are rejected with HTTP 413 **before** database insertion and local staging. An accepted file whose remote send later fails stays in durable local recovery staging; it is never blindly deleted or retried following an uncertain send. No change to live proxy size limits. Playback uses same-origin authenticated GET with single byte ranges; every range is ACL checked. Actual Android WebView playback and storage relay receipt/backup acceptance require isolated operator testing. No automatic migration or network access from media parsing.


### Legacy dual-bot prototype is not a deployment choice (#246)

Historical #246 introduced a strictly non-wired dual-identity bridge as a
safety alternative. The owner subsequently selected ONE existing bot identity
for Velvet Bot and Velour. #246 was closed as not planned. Do not start a
second bot, create a second storage chat or point the existing remote-only
receipts at another bot; their original bot/forum identity remains unchanged.
The prototype bridge is not called by either production worker.

### Local Bot API >20 MiB activation gate (#16; review only)

The official Local Bot API can upload files up to 2 GB, but that is **not** the current app/HTTP/relay capability. The bounded in-memory Velour path now supports MP4 only up to **32 MiB**, with normal duration/codec/resolution constraints. Existing authorized JPEG/PNG/WebP/GIF images remain at 16 MiB. Larger originals require a separate streaming ingest, multipart/relay and streaming verified recovery implementation with memory, disk, proxy and device tests. Do **not** raise DEFAULT_MEDIA_LIMIT or advertise 2 GB as the supported application limit merely because a Local Bot API binary exists.

The pre-existing deploy/local-bot-api.compose.yaml is **isolated synthetic staging**, not a production switch. It requires a reviewed digest-pinned official TDLib server image, private 0600 Telegram **application** API credentials, separate 0600 **test bot** credentials and private test forum, dedicated UID-owned quota-backed state/media/journal mounts, no published API port, non-root/readonly/drop-cap profiles and distinct isolated+egress networks. Stage identity, listener and image provenance must be checked without connecting the production bot. Run the synthetic >20 MiB acceptance runner against an actual **test** bot, including SHA-256 upload/readback, deduplication/restart, interrupted request and a denied foreign receipt. A TCP listener check alone is not a live Telegram acceptance.

Before switching the **existing storage bot** from Cloud to Local, independently confirm: (1) every same-token consumer and webhook/polling process is accounted for and quiesced; (2) exact bot and private-forum identities and both relay journals are preserved; (3) the complete latest production snapshot and key escrow have been independently decrypted/restored off-host; (4) Local Bot API getFile returns a real absolute path safely inside the dedicated bot-specific filesystem and the trusted relay has exactly that path mounted **read-only**; (5) the relay can reach telegram-bot-api:8081 on its private API network without exposing any listener to the archive or public host; (6) 32 MiB synthetic H.264 video, upload/seek/HTTP Range, scoped private ACL, retry and unconfirmed-send handling have passing **live** evidence. The trusted relay alone receives the bot token; the app must never have token or local-media mounts. Existing receipts remain bound to the same bot/forum; never copy a file_id to a different bot identity.

Only then use an explicit operator-controlled maintenance window to stop BOTH the Cloud relay and the main Velvet Bot (plus every other same-token Cloud consumer), perform the Telegram cloud logOut operation, switch the existing relay to STORAGE_RELAY_TRANSPORT=local and reviewed STORAGE_MEDIA_ROOT + read-only mount, activate the already prepared main Velvet Bot Local session, and restart Velour to renegotiate the verified relay ceiling. Telegram's logOut cannot log back into Cloud for **10 minutes** after success: record the rollback/cooldown plan **before** taking this step. This change cannot use an automatic Cloud fallback, and a failed local login must not cause unconditional deletion/retry of staged or already remote-only originals. Keep old encrypted offsite copies, original receipts, all pre-existing local files and previous containers until post-cutover recovery and live acceptance complete.

The telegram-primary choice already active on production is a retention policy, **not** proof that Local Bot API large-file transport is active. Until the separate live switch succeeds, the negotiated Cloud ceiling remains at 20 MiB and >20 MiB new uploads must be rejected before persistence. Original user media, runtime credential files and actual bot/forum identifiers never belong in the public repository or hosted CI.

Official upstream references: <https://github.com/tdlib/telegram-bot-api> and <https://core.telegram.org/bots/api#logout>.

### ONE existing bot · shared Local API client overlay (#16 / Velvet #4622)

The owner selected **one bot**, not a new token. The single source of truth
for the official Bot API server and the Velvet Bot's local-session option is
Stellmaria/Velvet at deploy/server/local-bot-api.compose.yml, which already
uses the exact API hostname telegram-bot-api:8081 and media path
/var/lib/velvet-telegram-files. Do not launch the separate synthetic Velour
deploy/local-bot-api.compose.yaml against the working bot: two Local servers
for one token can lose polling updates.

The optional, review-only Velour overlay
deploy/storage-relay.onebot-local.review.compose.yaml instead adds **no
Bot API container**. It changes only the candidate relay to
STORAGE_RELAY_TRANSPORT=local, attaches an **externally pre-provisioned
internal Docker network** shared with the single Velvet API service, and
bind-mounts the matching host media directory **read-only** at exactly
/var/lib/velvet-telegram-files. The relay's old receipt journal and existing
trusted app-facing alias stay unchanged; the archive itself receives no Bot
API token, TDLib filesystem mount or API network access. The optional
overlay also removes the relay's direct Cloud egress network; Local is not an
automatic Cloud fallback. Both the main bot and the relay require the same
non-root UID:GID to read media, but only the official API server may write
media and private TDLib state. The local API must have a separate egress
network for Telegram while the client-facing network remains Docker-internal.

Before operator review, run
bash scripts/check-onebot-local-relay-compose.sh. It resolves the Cloud
candidate and the layered Local candidate with purely synthetic credentials,
and verifies read-only mounts, no additional bot service, exact external
network and unchanged archive/app defaults; it never creates containers or
calls Telegram. In the actual host, additionally verify with read-only
docker network inspect that the shared network is Internal=true, contains
only approved clients, and the media directory source exactly matches the
Velvet Compose variable TELEGRAM_LOCAL_API_FILES_DIR (no path rewrites).
Never print unredacted Compose/Env output: bot IDs, file paths and Telegram
application credentials are private operations data.

A production cutover requires a **new immutable Local API image acceptance**,
verified app credentials, current private recovery with a *new independent*
restore off host, exact shared-token inventory including Arthur gateway,
direct Gemini owner alerts and operator scripts, safe quiescence of all
pollers/HTTP clients, explicit single polling owner and the coordinated
Bot API cloud logOut (Cloud return blocked for 10 minutes). Only after
those gates activate BOTH main Velvet Bot and Velour Local clients under
the same API. Pass getMe/current bot identity and the existing 49 canonical
plus 1 encrypted My Space Telegram readbacks without rewriting any receipt;
then send/stream a real synthetic 20-32 MiB video through Velour and a
20+ MiB watermark input through Velvet Bot, with exact SHA-256, HTTP Range,
authorization denial, restart, uncertain-send and network-failure checks.
Keep the previous containers, all thumbnail/orphan files, old backup keys
and encrypted off-host snapshots. No destructive cleanup during acceptance.

This overlay is *not* referenced by the ordinary deployment pipeline.
A green Compose check or merged PR does **not** authorize bot logOut,
set the production transport to Local or claim large-file LIVE acceptance.


## Personal workspaces (My Space)

Every already-authorized real user may enter My Space. Authentication and revocation remain in the canonical session database. The `/api/personal/` API resolves a separate SQLite store from the authenticated identity; its local author capability never authorizes writes to the canonical archive or other users' stores. No cross-workspace media references, actual messages to real people, AI replies or changes to canonical story data. The local workspace has one self phone, up to 20 original-character phones, the common launcher and existing archive apps. It uses a 512 MiB media quota per workspace and the configured filesystem reserve; at most 32 workspaces are admitted. The SQLite fallback has no personal Telegram outbox or relay; the gated PostgreSQL path described below adds encrypted personal transport after a reviewed migration. Layout choices remain local to the browser and are keyed by workspace and phone. Future custom themes and interaction with canon require separate scoped designs.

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

**Do not enable on live data yet:** the remote-aware PostgreSQL backup/restore flow now supports private relay rehydration in isolated synthetic tests, but real private-forum readback, independently protected off-host copies and complete live rollback have not yet been accepted. Telegram is not a guaranteed permanent backup, and the forum's access model does not inherit the Mini App's private-album ACL. Maintain independent recovery copies before activating, verify backup/restore with remote-only fixtures, and perform real-client gallery/video acceptance plus live rollback verification. My Space has its own separate, disabled-by-default encrypted Telegram outbox and retention mode (#159); enabling canonical retention does not activate or alter personal storage. Existing media must not be deleted through an ad hoc shell command.

#### Offline backup and restore with Telegram-only originals (release candidate)

When a canonical PostgreSQL original is marked `remote`, a normal offline `npm run backup:postgres` **fails closed** unless an explicitly approved private relay readback has been configured. For the trusted offline operator only, set `VELOUR_BACKUP_CONFIRM=velour-offline-maintenance`, `VELOUR_BACKUP_REMOTE_CONFIRM=verified-private-relay-readback`, `MEDIA_STORAGE_MODE=telegram-forum-mirror` and the existing private `STORAGE_RELAY_KEY`, `STORAGE_CHAT_ID`, `TELEGRAM_BOT_ID` alongside the dedicated PostgreSQL socket/password and private media/backup directories. The fixed internal relay must be reachable and its bot/forum identity must match. Stop application writers first, while keeping only the trusted read-only relay transport available for original retrieval. Never put tokens, real forum IDs or file paths in source, shell history, CI or logs.

The snapshot verifies matching confirmed receipts, fetches each missing original from Telegram through the bounded relay, verifies SHA-256 and exact length, and writes a complete private format-2 backup with **local** original descriptors and recomputed local storage accounting. It does not change the live PostgreSQL state. With no relay, a missing receipt, a hash mismatch or an interrupted transfer it cannot report success. The snapshot root manifest is written last; incomplete staging directories are not valid backups. Keep both database metadata and all original bytes together, and transfer encrypted backup snapshots off-host according to the private operator policy. Telegram alone is not an independent backup.

Restore with the existing isolated, empty PostgreSQL 18 importer into a separate private media root with enough space for **all** originals. The restored archive deliberately starts with local copies, even if the source was Telegram-only. Verify row counts, foreign keys, original digests, isolation and actual image/video reads before switching runtime. A return to `MEDIA_STORAGE_MODE=local` is safe only after the remote-only source metadata is fully restored to local. This feature is not permission for production deletion; a real private Telegram relay acceptance, full remote-only restore, separately preserved recovery copy and operator-approved cutover remain release gates. My Space originals have separate gated encrypted retention and independent recovery requirements (#159).

### Staged encrypted My Space originals in the existing Telegram forum (#159)

**Not enabled in production.** `server/personal-media-crypto.mjs` defines a versioned AES-256-GCM envelope for *personal* originals. It takes an operator-provided 32-byte master key in a private, owner-only 0600 file, outside Git, Telegram and PostgreSQL. HKDF-SHA-256 derives separate workspace keys using a domain-separated workspace identity and versioned key ID. Each encryption uses a random 96-bit nonce; associated data authenticates the exact workspace, key ID, original digest, length and MIME. An altered envelope, wrong key, wrong scope, wrong MIME or changed content fails closed. Ciphertext SHA-256 and length are **separate** from original digest and size. Key-ID versioning allows prior derived keys from the same retained master; independent master rotation/recovery requires a separately reviewed keyring and protected operator backups.

`server/personal-encrypted-relay.mjs` prepares a ciphertext for the **existing trusted forum relay**, with a secret-derived opaque high-range forum topic ID distinct from ordinary canonical phone IDs. It sends `application/octet-stream` as a document using only the ciphertext SHA-256 filename, verifies the full returned ciphertext and decrypts it after readback. The existing relay and Telegram adapter now accept that exact binary MIME alongside images/audio/video; unrelated MIME types remain invalid. Existing canonical photos are unchanged; **a pre-existing `.bin` is not proof of encryption**. No real photos, account identifiers, master keys or chats are embedded in public source.

The encrypted adapter is connected to the existing My Space upload form behind a disabled-by-default PostgreSQL release flag. It creates private opaque topics and per-workspace durable receipts only after controlled activation; this is not yet a production cutover. `prepareOriginal` yields an opaque ciphertext blob; a future PostgreSQL workspace outbox must durably persist it and a reservation *before* calling the single-attempt `uploadOnce`. Unknown send outcomes must be reconciled, never regenerated/retried using a different nonce. A persistent per-workspace receipt journal, authenticated HTTP retrieval, offline restore with securely backed-up keys, encryption at rest for remaining originals, private off-host recovery and real Telegram acceptance must all pass before any personal server media is deleted. This release intentionally keeps My Space local, makes no deployment or runtime changes and does not replace issue #158 canonical cutover.

#### My Space durable encrypted outbox and optional HTTP remote reader (#159, staged)

The personal ledger DDL is now part of the reviewed PostgreSQL schema contract. An explicit, **offline-only** operator migration is available through `npm run upgrade:personal-ledger` in check/apply modes; the application never auto-creates or migrates production tables. **Do not apply it to production without a verified independent recovery copy and approved maintenance window.** Legacy personal schemas with no ledger remain accepted only while autosync is OFF; enabled autosync requires the full upgraded schema. Native backup and restore support both prior snapshots without a ledger and new snapshots containing a ledger with authenticated ciphertext BYTEA values. A registered, authenticated personal workspace can internally construct a ledger, which first checks that the original already belongs to that workspace and persists its *encrypted* ciphertext in PostgreSQL with status `pending`. The unique scope-local plaintext SHA remains metadata; unrelated workspaces cannot share outbox records. The ledger commits `uncertain` **before** calling the Telegram transport. If a send response is lost, the ciphertext stays for manual receipt reconciliation and cannot be sent again automatically. A received Telegram document receipt commits as `received` before an independently verified remote readback. On success, the ledger marks `confirmed` and drops the staged ciphertext bytes from the live table. A restart can verify a `received` record without reuploading. Do not equate release of live BYTEA storage with physical erasure of PostgreSQL WAL/snapshots.

An optional `createApp({personalRemoteOriginals})` server-side injection permits HTTP reads of remote-marked personal originals **after** personal session and photo ACL checks and performs a second ACL/identity check after the encrypted download. The value comes from the authenticated workspace selected on the server, not from a Telegram reference, HTTP parameter or client role. Failures return 503 without falling back to an unverified original. The default `personalRemoteOriginals=null` disables the new path and existing production app composition does not pass a resolver. Fixture-only acceptance covers two real PostgreSQL workspaces, successful and interrupted send/readback, process restart, authenticated personal HTTP reads and corrupt remote bytes. Video ranges reuse the existing authorized, bounded server media path but still require real-device acceptance. No new SQL schema, runtime credentials, Telegram messages or original deletion is present in production.

**Remaining live cutover gates:** apply the reviewed migration only under offline recovery acceptance; reconcile any `uncertain` Telegram sends using trusted external evidence; independently back up and restore the master key and encrypted off-host native snapshot; perform real Telegram and Android/iOS upload/readback/video acceptance plus rollback. The optional retention lane described below never runs unless all release flags are explicitly set.

#### Automatic in-app My Space uploads (staged, feature OFF by default)

The long-term workflow is the normal **Add Photos / MP4** form inside Velour. With an approved, configured personal sync lane, the server first saves the authenticated user's original locally (bounded temporary recovery copy), creates a workspace-bound encrypted outbox record, and immediately responds to the upload with `storageState: queued`. A separate serial worker sends only ciphertext to the **existing** Telegram storage forum, verifies independent readback, and records a durable per-workspace receipt. The client never handles encryption keys, Telegram bot credentials, chat IDs or manual uploads. The gallery upload toast reports how many files are waiting for Telegram; on a staging failure it reports `local-pending` while keeping the original accessible. New content is not falsely marked Telegram-complete while queued.

If the app crashes after a successful local photo insert but before outbox staging, the private coordinator scans registered personal workspace roots, verifies the original bytes and stages the missing entry. Startup can resume `pending` and independently reconfirm `received`, but **never blindly resends `uncertain`** (which requires durable Telegram-side evidence). The client is not asked to upload again. Only one trusted server worker may run against this private dataset; the current process-local active lock is not a distributed lease.

Composition is opt-in via `PERSONAL_MEDIA_AUTOSYNC=1` with `PERSONAL_MEDIA_RELEASE_CONFIRM=approved-private-recovery`, a private owner-only 0600 32-byte `PERSONAL_MEDIA_KEY_FILE`, `VELOUR_DB_BACKEND=postgresql` and `MEDIA_STORAGE_MODE=telegram-forum-mirror`. Startup verifies the relay identity and the existence of the outbox table in every registered workspace. This configuration is **NOT approved for live activation yet**: the schema inspector, native backup/export and restore importer now support the ledger in tested isolated fixtures, but production migration, independent protected off-host recovery, real forum readback and live rollback acceptance have not been completed. The default `PERSONAL_MEDIA_AUTOSYNC=0` keeps existing local My Space behavior and does not create Telegram topics. No production config is changed by the PR.

**Most important: synchronization is NOT deletion.** The default `PERSONAL_MEDIA_ORIGINAL_RETENTION=keep-local` retains verified local originals. After separately proven independent backup/restore and real Telegram acceptance, the operator may explicitly select `telegram-primary` with `PERSONAL_MEDIA_OFFHOST_RESTORE_CONFIRM=operator-verified-independent-restore` and enabled autosync. The background worker then freshly verifies the encrypted original through Telegram, atomically switches its PostgreSQL location to `remote` with corrected local accounting, and only after commit unlinks the exact SHA-256 verified server original. A crash or Telegram outage cannot blindly delete an unconfirmed file. The worker reconciles left-over originals after startup; thumbnails and bounded RAM cache remain. No automatic secure erasure of old WAL, snapshots or backups is claimed. Existing photos are never bulk-deleted just because their extension is `.bin`.

#### Interactive Telegram-only viewing performance (staged, #159)

**The fast path is thumbnails first, then a short-lived decrypted RAM cache.** The current gallery already loads local WebP thumbnails independently of remote originals and shows an authorized thumbnail immediately in the viewer while the original is pending. The in-app image viewer also retains decoded photo object URLs only for the current/adjacent images, now up to 90 seconds, and prioritizes prefetch of the *next* photo during forward swiping. The browser avoids speculative full-original prefetch when Save-Data is enabled and clears viewer bytes on logout, pagehide and personal-space changes.

For authenticated My Space remote-only reads, the optional private coordinator now maintains one process-wide, bounded plaintext-only-in-RAM cache, **not an original-file directory**. Limit: 32 MiB, six entries, 90-second absolute TTL, up to three distinct concurrent remote reads; simultaneous requests for the same workspace+SHA share one Telegram readback. The cache uses a *workspace-scoped key and full confirmed ciphertext receipt identity*, with a fresh PostgreSQL confirmation check before and after each use; any changed/revoked receipt rejects cached data. Cached bytes are copied before returning so callers cannot mutate the stored buffer. Authenticated album/photo and session authorization still occurs before and after media reads in the HTTP layer. TTL, LRU budget and process shutdown clear the decrypted bytes; no persistent local originals are created by this feature.

This also accelerates videos: after the first verified full-video fetch, subsequent HTTP Range reads (seek/rewind) reuse the same bounded RAM buffer. This is **not chunked Telegram streaming**: the first uncached original/video read still needs one Telegram round-trip, and large/slow videos will not start instantly on a cold cache. The existing poster/thumbnail remains fast. The absence of production latency measurements means no p95 or first-frame time guarantee is claimed; benchmark the real Telegram relay on target Android/iOS before release. The cache is never consulted for upload confirmation, backup, eviction or migration; these always require independent fresh verified remote readback. It is active only with the same disabled-by-default My Space sync lane after its release gates.


#### Gated personal PostgreSQL recovery and operator cutover (#159, not activated)

**Before any production change:** stop application writers; obtain a separately encrypted, independently recoverable off-host snapshot and backup of the 32-byte personal media master key (stored separately from database/forum with at least two controlled recovery holders). Verify restoration on an empty isolated PostgreSQL 18 system, including personal workspaces and exact byte hashes. Protect every backup bundle: the native format-2 backup deliberately contains plaintext original bytes after rehydration, despite encrypted Telegram storage. A local backup directory is not an independent off-host copy.

The explicit additive ledger migration command is:
`VELOUR_PERSONAL_LEDGER_UPGRADE_CONFIRM=velour-offline-maintenance VELOUR_PERSONAL_LEDGER_UPGRADE_MODE=check npm run upgrade:personal-ledger`
and only after the offline maintenance prerequisites and dry run pass, repeat with `MODE=apply`. The operator supplies the existing private dedicated PostgreSQL socket/password-file environment. Check mode never writes; apply runs under an exclusive database advisory transaction and refuses unexpected/mixed layouts. No migration from a public CI workflow or app startup.

For an offline native snapshot that contains Telegram-only personal originals, the trusted recovery operator must additionally opt in using `VELOUR_BACKUP_PERSONAL_REMOTE_CONFIRM=verified-encrypted-telegram-readback`, `MEDIA_STORAGE_MODE=telegram-forum-mirror`, the private `PERSONAL_MEDIA_KEY_FILE` and allowed `PERSONAL_MEDIA_KEY_IDS` (defaults to `primary-v1`), and the existing server-side relay identity/credential. The offline backup loader independently downloads and decrypts each confirmed encrypted object, verifies plaintext SHA-256 and exact length, exports it as a local original and adjusts only the **exported** usage metadata. Pending/uncertain encrypted ciphertext and receipt journals are preserved as base64-bound native binary values. Bad keys, missing Telegram documents, corrupted content or unconfirmed receipts reject the backup rather than produce a successful manifest. The original source database is unchanged.

**Cutover is two distinct operator decisions:** (1) enable `PERSONAL_MEDIA_AUTOSYNC=1` with `PERSONAL_MEDIA_RELEASE_CONFIRM=approved-private-recovery` and matching identity to stage uploads, while keeping `PERSONAL_MEDIA_ORIGINAL_RETENTION=keep-local`; (2) only after tested off-host independent restore and real-device Telegram/photo/MP4 acceptance, explicitly select `PERSONAL_MEDIA_ORIGINAL_RETENTION=telegram-primary` and `PERSONAL_MEDIA_OFFHOST_RESTORE_CONFIRM=operator-verified-independent-restore`. Never simply remove files with a shell wildcard or change storage mode to `local` while remote-only rows remain. If the relay or key fails, restore originals from the independently protected snapshot into a new private root, verify every SHA, then restore local PostgreSQL accounting before switching service settings.

**This documentation does not constitute live acceptance.** The default remains local retention and existing live data is untouched. Independent off-host storage/key recovery, live encrypted transport test, reliable ambiguous-send reconciliation, user-device latency measurement and owner-approved rollback must still be completed and evidenced before any live original eviction. Canonical galleries use the separate #16/#158 cutover gates.

**Canonical-only release safeguard (#16, post-#159 integration):** `MEDIA_ORIGINAL_RETENTION=telegram-primary` also requires the explicit operator runtime assertion `CANONICAL_MEDIA_OFFHOST_RESTORE_CONFIRM=operator-verified-independent-restore`. This is a safeguard, not automatic proof of recovery. The canonical and personal modes must be independently accepted and may be enabled separately; neither is activated by a Git merge. Do not copy this confirmation into production configuration until an independently encrypted off-host snapshot, recoverable key material, isolated restore and genuine Telegram readback have actually passed.

#### Coupled PostgreSQL release schema migration (#159 + #171)

Existing production PostgreSQL predating both the encrypted My Space ledger
and character draft/version tables cannot safely apply the two older
independent migrators: each expects the other's new tables. After stopping
application writers and verifying independently protected off-host recovery
and an empty-host restore, use only the operator-only combined CLI:

    VELOUR_RELEASE_SCHEMA_CONFIRM=velour-offline-maintenance VELOUR_RELEASE_SCHEMA_MODE=check npm run upgrade:release-schemas

Review pending counts, then only in an approved downtime window run:

    VELOUR_RELEASE_SCHEMA_CONFIRM=velour-offline-maintenance VELOUR_RELEASE_SCHEMA_MODE=apply npm run upgrade:release-schemas

Both commands use the dedicated protected PostgreSQL environment. The
combined migration validates exact complete/absent feature sets and creates
both additive feature groups in one guarded transaction. It refuses mixed,
unexpected and partially migrated layouts; never runs from app startup.
Take a new verified post-migration snapshot before eviction of originals.
Real recovery, Telegram transport and rollback acceptance are separate gates.


### One-existing-bot Local API · read-only runtime structural acceptance (#16)

The synthetic Compose check alone does not prove that the *running* official API,
Velvet Bot and Velour relay share a private network and the exact host media
source. After the approved coordinated cutover is performed, use the standard
library-only `scripts/check_onebot_runtime_readiness.py` with `--live` on
the authorized host. Its default is not live: the operator must explicitly
specify `--live`, `--network`, and the reviewed immutable `--approved-image-id`
(64 hex digits, without `sha256:` is accepted). The checker uses only
`docker inspect` and `docker network inspect`. It never authenticates,
uploads, downloads, logs out, starts, stops or modifies anything.

Provide the actual approved `--api-container` name, not the older
`velour-telegram-bot-api-stage`. The stage's older files directory is not
compatible. Expected canonical destination for **all three** containers is
`/var/lib/velvet-telegram-files`. The official API mounts the same host
source RW, while the two clients mount it RO. Its private TDLib
`/var/lib/velvet-telegram-state` source must never be mounted into either
client or the archive. The selected shared Docker network must be internal
and have exactly these three authorized peers. The Local relay must have no
direct egress, no published port, and still match the original bot token
in memory. The archive app must receive no Bot API token or media mount.
The checker does not expose any token, hash or raw Docker inspection JSON.

Example, with private operator-reviewed values substituted only on the host:

```bash
PYTHONDONTWRITEBYTECODE=1 python3 scripts/check_onebot_runtime_readiness.py \
  --live \
  --api-container <approved-single-api-container> \
  --network <approved-docker-internal-network> \
  --approved-image-id <reviewed-immutable-image-id>
```

A successful structural check emits `ONE_BOT_RUNTIME_STRUCTURE_PASS` and an
explicit notice that the **real provider upload/readback and recovery have not
been tested**. Any failure exits with status 2 and a fixed
`ONE_BOT_RUNTIME_READINESS_HOLD` reason, never an exception containing
production secrets. No automatic fallback or production mutation occurs.

The required next acceptance steps are *separate*: current bot getMe identity,
readback of existing 49 canonical and one encrypted My Space Telegram receipts,
real 20–32 MiB Velour media upload/getFile/Range/ACL and Velvet watermark,
unknown-send reconciliation, app restart, current off-host independent
backup/restore and the planned rollback with Telegram's 10-minute Cloud
re-login limitation. A green check never authorizes `logOut`, an automatic
merge or deletion of old originals. Synthetic fixtures for the checker run
in existing GitHub-hosted CI; no production Docker/credentials are available
to that CI.

## Optional browser login (Telegram OpenID Connect)

Browser access is disabled by default. Keep the existing Mini App and its Ed25519 verification unchanged. An external browser uses the official Telegram Authorization Code flow with S256 PKCE, a five-minute one-use state/nonce bound to a Secure HttpOnly SameSite=Lax flow cookie, and server-side RS256 ID-token verification. The signed numeric profile `id` (not `sub` or username) is mapped to the same current role policy, phone grants, personal workspace and opaque Strict session cookie. Only `openid profile` are requested; no phone-number or messaging permission. Pending login flows are process-local, bounded and discarded on restart; use a single instance or sticky routing during the flow. Existing sessions remain valid according to the existing session policy.

Operator-only activation after reviewed code and synthetic CI:

1. In BotFather, choose the existing application bot, Login Widget, and register the exact existing HTTPS application origin and exact callback `APP_ORIGIN/api/browser-login/callback`. Use the default RS256 signing algorithm. Confirm the client ID equals `TELEGRAM_BOT_ID`. This is not a change to the Mini App menu or Bot API token.
2. Save the separate Login Widget Client Secret in a private runtime-only file, readable only by the service user, mounted read-only. Configure its absolute path as `TELEGRAM_LOGIN_CLIENT_SECRET_FILE` and set `VELOUR_BROWSER_LOGIN=1`. Never place credentials in git, client JS, a public issue or CI. The disabled default requires no secret. Invalid enabled configuration fails startup without printing credentials.
3. Ensure bounded outbound HTTPS to `oauth.telegram.org` for token exchange and JWKS, normal CA verification, and exact same-origin HTTPS proxy routing. Do not log callback query strings (including state/code), request bodies, authorization headers or cookies. Do not loosen existing session cookies, CSP, reader admission, media ACL or personal workspace isolation. Verify configured proxy request limits before enabling public browser access.
4. Test with actual authorized owner, scoped coauthor, ordinary reader and a denied identity under the applicable reader policy. Verify same account/workspace, scoped edit restrictions, private media denial, login cancellation, session expiry, logout and normal Mini App login. A synthetic pass is not live acceptance. To disable new browser sign-in, set `VELOUR_BROWSER_LOGIN=0` and recreate the reviewed service by the normal deployment procedure; already issued sessions continue until normal expiry/revocation. Revoke sessions through the existing controlled session procedure if incident response requires it.

Official contract: https://core.telegram.org/bots/telegram-login and https://oauth.telegram.org/.well-known/openid-configuration. No production activation is performed by tests or CI.

### Bilingual dossier storage (#280)
The Russian dossier remains authoritative; one English snapshot is stored separately per exact phone and effective date within its existing workspace. No translation provider or background job is enabled. Explicit authenticated author reads with `locale=ru` return the source revision and changed-field status; `locale=en` returns the complete current translation or no dossier with a missing/stale/unavailable status. Existing reads without locale and Russian-only saves remain supported. An assisted paired save uses the existing dossier POST with `fields`, `published`, `translation` (English fields), and `expectedSource` (exact current source revision, null only if the exact date has no row). For dated reads that resolve a prior version, use its returned effective date to update it, not the requested as-of date. A new dated version uses null. The server validates field keys, provenance, source IDs/URLs/citation markers and relationship target bindings; a source conflict returns 409. Both versions are committed in one workspace transaction. English publication follows the Russian row. Stale translations are retained privately, not returned as current.

This release introduces `dossier_translations` in every registered workspace. The new PostgreSQL runtime expects the new table set. Do not start it against the previous layout or deploy without an approved offline maintenance window and independently restored native+relay recovery point. With all writers stopped and the existing protected dedicated PostgreSQL connection configuration, first run:

    VELOUR_DOSSIER_UPGRADE_CONFIRM=velour-offline-maintenance VELOUR_DOSSIER_UPGRADE_MODE=check npm run upgrade:dossier-translations

Only after approved recovery and successful check, repeat with MODE=apply (the full variable is VELOUR_DOSSIER_UPGRADE_MODE). The exclusive offline transaction creates the empty table and FK in every registered workspace; partial migrations are rejected. No application startup migration. Verified old backups may omit the new table; import creates it empty. New backups include the English snapshots and source hashes. Before allowing writes, verify new runtime and new independent backup/restore. Rollback before writes uses verified prior schema/image; after writes preserve both languages in a verified snapshot and use a separately reviewed recovery procedure. No drop-table rollback of populated translations. No private translations belong in source control.
