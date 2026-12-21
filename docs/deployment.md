# Deployment and trust boundary

## Separate runtime
Deploy the reviewed source on an independent runtime with Node 22.x, a non-root service account, private persistent storage and a dedicated HTTPS reverse proxy. No CI runner is a production host. Configure environment variables privately, outside the checkout. The service binds to 127.0.0.1. Reverse proxy must preserve the application's exact public origin, enforce TLS, limit request bodies to 16 MiB (plus ordinary HTTP headers), apply request/rate limits, and never log authentication headers, cookies, initData or request bodies. Do not mount another application's databases, code or secrets.

- TELEGRAM_BOT_ID: numeric ID of the intended bot; no bot token needed.
- AUTHOR_ID: real Telegram user ID of the single author; not a fictional character ID.
- READER_IDS: comma-separated explicit allowlist; omit for author-only.
- APP_ORIGIN: exact HTTPS origin, no trailing slash.
- DATA_DIR: dedicated absolute directory outside the repository. Set filesystem ownership to the runtime service account. SQLite holds both media and metadata in this first slice. Keep backups private.
- PORT: loopback port (default 8780).

Example placeholders in .env.example are not working values. Load environment using the service manager. No development authentication bypass is implemented. Only the production Telegram Ed25519 public key is accepted by the runtime. Missing signatures (including older clients), invalid bot IDs, expired signatures and unknown user IDs fail closed. Auth payloads are valid for at most five minutes with a 30-second future skew; signed data is used only to establish an opaque session. Sessions expire after 12 hours and roles are rechecked every request. Session cookies are Secure, HttpOnly and SameSite=Strict; verify actual native WebView compatibility. Do not weaken verification to support incompatible clients.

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
