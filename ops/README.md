# Private release and offsite recovery tooling (#263)

Source-only tooling. Public CI uses generated fixtures and must never connect to
either real host. This is the first bounded slice of the reusable release
operator, not an installed service or permission to deploy.

## Trust boundaries

- Production creates the native format-2 backup and consistent relay SQLite
  snapshot under the approved offline procedure, then encrypts the archive to
  the reviewed recovery recipient. It publishes only the CMS envelope, a bounded
  aggregate evidence file and immutable manifest. No plaintext or key is
  accessible to the transfer account.
- The separate recovery host pulls with a dedicated identity, pinned known_hosts
  and strict SSH options. Provision a forced command for the dedicated reader:
  call the installed root-owned offsite.py serve with fixed export, ACK and signer
  paths. Use restrict/no forwarding/no PTY; no arbitrary shell/SFTP. The
  protected export directory is owned by root, group-readable/traversable by the
  reader, not group-writable. The ACK directory is private to the reader and
  contains only validated signed envelopes. Use protected ancestor directories.
  The root verifier must always revalidate an ACK, not trust its existence.
- Recovery requires an explicitly provisioned, exact-revision, clean trusted
  source checkout and reviewed dependencies, Node 22.22.1 and PostgreSQL 18.
  Incoming manifests do not authorize a git checkout, installation or execution.
  Recovery runs as a dedicated non-root user on the recovery host, never on
  production, with a private local PostgreSQL socket and no TCP listener.
  Decryption and signing keys remain in the private recovery trust domain; the
  SSH transfer key is separate. Only the public receipt verifier is on production.
  Install and protect the runner, its dependencies, key paths and configuration.
- The signed acknowledgement binds the exact revision, ciphertext, native
  bundle tree and relay logical hash to the immutable manifest. It is an
  operator attestation, not a proof independent of the trusted recovery host.
  The verifier checks the actual ciphertext again, signature and freshness.
- No automatic deletion of originals, older backups, restored data or DB
  directories. Capacity exhaustion, missing/unknown revision, corruption,
  unavailable SSH, stale snapshot, invalid proof or concurrent worker => HOLD.

## One bounded recovery pass

All paths and endpoint/key values below are placeholders; provision them privately.
Use absolute paths and an approved dedicated account. Do not copy real values into
this repository, CI, issues or logs. A future host scheduler may call the recovery
worker using protected configuration; installation and scheduling require separate
review and live acceptance.

Production operator, after successful native+relay backup and encryption:

    python3 ops/offsite.py publish --source "$SEALED_BACKUP" \
      --root "$EXPORT_ROOT" --reader-gid "$READER_GID" \
      --captured-at "$TRUSTED_ORIGINAL_CAPTURE_UTC"

The capture timestamp is the original UTC timestamp recorded by the trusted quiesced backup operator, not the current publication time. It is bound into the immutable snapshot ID. Republishing cannot make an old archive fresh. Never derive it from an untrusted file or a transfer timestamp.

Expected source files: recovery.cms, backup-evidence.json. The latter uses exact
fields revision (40 hex), old_id (64 hex), encrypted_sha256,
native_tree_sha256, relay_logical_sha256, workspaces (personal count), totals
(mediaCount, mediaBytes, metadataRows). All digest fields except revision are
64 hex. The publisher validates envelope format, not actual decryption; only
independent recovery may supply PASS.

Recovery operator (latest immutable archive, or explicitly selected --id):

    python3 ops/recover_once.py --root "$RECOVERY_ROOT" --work-root "$RESTORE_ROOT" \
      --source "$REVIEWED_SOURCE" --pg-bin "$PG18_BIN" --pg-share "$PG18_SHARE" \
      --node "$NODE22" --key "$RECOVERY_KEY" --cert "$RECOVERY_CERT" \
      --host "$PINNED_HOST" --user "$READER" --known-hosts "$KNOWN_HOSTS" \
      --identity "$PULL_IDENTITY" --signing-key "$RECEIPT_SIGNER"

Optional --pg-lib supports separately provisioned PostgreSQL libraries. The
worker serializes runs, verifies the exact source SHA, imports into a newly
initialized dedicated cluster, re-exports and compares every bundle file and
media hash, checks the relay logical digest, stops the cluster, atomically
publishes the local restore receipt, signs it and returns the signed ACK via
the restricted SSH command. If the ACK is lost, the next pass revalidates the
ciphertext and resends exactly the same signed envelope without another restore.
The newest snapshot must match the installed trusted revision; otherwise HOLD.
An explicit --id is for a selected pending release point, not a bypass of freshness.
Default freshness is 24 hours; policy maximum is seven days. Bounded SSH
transfers, disk reserve and unpack size prevent unbounded work. Private restore
staging is retained for operator-controlled retention.

Production verifies the exact ACK with the separately provisioned allowed
signers file (principal velour-recovery, namespace velour-offsite-v1):

    python3 ops/offsite.py verify-receipt --root "$EXPORT_ROOT" --id "$SNAPSHOT_ID" \
      --signers "$ALLOWED_SIGNERS" --max-age 86400 < "$SIGNED_ACK"

A successful transfer alone is not a successful independent restore.

## Release gate

    python3 ops/release_gate.py --repo "$REVIEWED_CHECKOUT" \
      --live "$ATTESTED_LIVE_SHA" --target "$REVIEWED_MAIN_SHA"

Optionally compare a previously prepared exact commit with the current main
using `--prepared <prepared-revision>`. The comparison requires ancestry,
an exact regular-file Git inventory of all copied runtime/build inputs, and
only known non-application intervening changes. Equal content identifies an
artifact-reuse candidate, not an accepted image or CI attestation. Keep its
original build revision and immutable digest; do not relabel or invent a new
CI receipt. The protected activation binding still requires separately
reviewed provenance reuse.

This is a read-only plan over the fetched origin/main and exact ancestor
baseline. It deliberately never returns deployment authorization. Use
`delivery_scope` and `delivery` before preparing application images:

- `source-only`: documentation, tests, CI and known operator/tooling paths
  alone do not require a new application image, switch, migration or release
  recovery. Tooling changes still require their own source review and, if
  needed, separately governed operator installation. Compare with the
  actual live revision as well: an earlier unreleased runtime change remains
  outstanding even when the most recent commit is tooling-only.
- `schema-check`: application/build inputs changed; classify the actual
  database state with the trusted read-only migration probe, not the
  filename or the fact that server logic changed.
- `compatible-candidate`: trusted old and target observations both report
  the same verified no-op state. No migration execution is indicated.
  This is decision support, not proof of semantic compatibility, security,
  rollback, or permission to skip an existing activation gate.
- `migration-candidate`: valid target pending/reconciliation observation;
  the protected migration route still requires exact catalog and plan,
  independent recovery, compatibility and approval.
- `hold`: unrecognized delivery paths, unknown or mismatched schema
  evidence. Do not infer safety from a filename or retry as a lower tier.

The legacy `risk` field remains the conservative activation policy, not
a database migration decision. `required` retains existing protected
activation gates for runtime changes. The no-runtime route never calls
the app release operator. This slice does not change installed behavior:
the lightweight live compatibility route, exact artifact provenance
reuse, and one-time host integration still require acceptance under #326.
Do not start a fresh migration rehearsal just because the release planner
or an unrelated UI/CI file changed. An outstanding real migration remains
subject to its existing recovery requirements. Before writes, compare
quiesced content to independently verified proof. Never restore an old
runtime against incompatible data or drop populated data.

## Remaining integration and live acceptance

The source slice does not install SSH grants or timers, make a production backup,
select a migration automatically, or switch containers. Separate host-specific
operator integration must use the existing protected release lock, exact runtime
configuration, AI pilot/idle ledger guards, migration-specific rollback and
health/authorization smoke; it must consume verified proof rather than accept
untrusted input. Never enable new privileges or new paid requests. Verify actual
two-host SSH restrictions, independent restore of a real authorized snapshot,
capacity/retention, failure recovery, and a supervised deployment before claiming
one-command production deployment. Retain all earlier recovery points.

## Developer-only full native rehearsal

Use an empty private synthetic serial source root created with
`mktemp -d "$HOME/vu-restore-fixture-XXXXXXXX"` and run the existing
`VELOUR_SERIAL_RESTORE_PHASE=source` fixture script with
`VELOUR_SERIAL_RESTORE_ROOT` pointing there. Then run
`test/offsite-native-rehearsal.py` with that fixture root, private work parent,
reviewed local PG18 binaries/share/libs and Node 22.22.1. The script generates
fresh test keys, an encrypted archive, a synthetic relay journal and runs the
actual restore worker twice. It uses in-process transport; real restricted SSH
acceptance remains separate. Do not pass real backup material.

## Supervised recovery and quiesced release handoff

The next source slice provides a unit renderer and a bounded root-side
handoff. Neither installs a service nor grants deployment.

Render a **private** operator-reviewed JSON configuration with these fields:
`account` (dedicated non-root recovery OS account), `host` (pinned numeric
IPv4 endpoint), `user` (restricted SSH reader), and absolute paths `ops`,
`root`, `work-root`, `source`, `pg-bin`, `pg-share`, `node`, `key`,
`cert`, `known-hosts`, `identity`, `signing-key`, optionally `pg-lib`.
All values are local trusted configuration, not remotely supplied metadata.
Do not place actual configuration in Git or public CI.

    python3 ops/recovery_units.py --config "$PRIVATE_CONFIG"

Output is JSON mapping the two unit filenames to their contents. Review and
stage it privately. Use an existing approved dedicated account with no new
privileges. Confirm installed executable/dependency identity, owner/modes,
disjoint state directories, free space and cgroup v2/IP-filter support on the
target host. Verify both units with systemd-analyze verify before an approved
root installation. The service runs the reviewed worker under one cgroup,
with no new privileges, a private temporary directory, read-only host paths
except the two state roots, one CPU, 2 GiB maximum memory, bounded tasks and
a 45-minute start deadline. The IP allowlist is an additional host-side
constraint; do not activate if the host cannot enforce it. The timer polls
two minutes after the preceding service becomes inactive; never auto-start
an application or fetch/execute an unreviewed source revision. Check failed
service visibility, cancellation and cgroup cleanup in the actual environment
before enabling the timer. Unknown or stale revisions, insufficient capacity
and failed restore remain HOLD; no automatic deletion.

The root release operator may call the bounded handoff after **its own**
approved quiesced native/relay capture, under its existing exclusive release
lock, while writers remain stopped:

    python3 ops/release_evidence.py \
      --source "$SEALED_BACKUP" --root "$EXPORT_ROOT" --acks "$ACK_ROOT" \
      --signers "$ALLOWED_SIGNERS" --reader "$RESTRICTED_READER" \
      --captured-at "$TRUSTED_ORIGINAL_CAPTURE_UTC" \
      --expected-revision "$ATTESTED_LIVE_SHA" \
      --expected-container "$ATTESTED_LIVE_CONTAINER_ID"

Install the reviewed Python modules together under a root-owned protected
operator directory, separate from the reader's writable ACK directory.
The caller supplies the actual live identity and original capture time;
neither comes from the reader. The handoff publishes immutable ciphertext
and checks its exact evidence, then waits for the matching signed ACK.
Default wait: 300 seconds; default capture freshness: 900 seconds.
Hard maxima: 900 seconds wait and 3600 seconds capture age. The monotonic
wait budget is rechecked after verifying the ciphertext and signature.
Missing ACK is bounded; malformed, symlink, FIFO, stale or mismatched ACK
fails closed. ACK contents are read with no-follow/nonblocking protected
file handling and verified by root against the original published ciphertext.
No arbitrary shell or remote trigger is invoked.

The result includes exact snapshot ID, original evidence SHA-256, container
identity, verified restore hashes and `deploy_authorized: false`. It is one
proof, not a rollout decision. The caller must independently verify current
live/container identity, quiesced native and relay content, exact target CI,
owner approval, image/config, migration and rollback readiness; on timeout
or failure follow the reviewed resume/rollback path. Do not retain a
quiesced production service indefinitely waiting for a recovery host.
A supervised smoke and migration-specific pre/post restore comparison
are still required. No runtime switch or capture producer is added here.

## Explicit fresh recovery capture

The capture-only coordinator uses the existing exclusive deployment lock
and a root-protected operator configuration. It is not a periodic snapshot
timer and cannot deploy a new application version. Install the reviewed
`ops` directory beneath a root-owned protected directory. Invoke from its
parent with a controlled environment and the Python module form.

    python3 -B -E -s -m ops.capture_host --config "$PRIVATE_CAPTURE_CONFIG"

This is a read-only preflight. The private root-owned mode-0600 JSON has
exact fields:

- Absolute paths: helper, pilot_guard, recipient, backup_root, lock,
  export, acks, signers. All ancestors must be root-owned and non-writable
  by group/others. The lock must be the existing private deployment lock.
- SHA-256 values: helper_sha256, pilot_guard_sha256, recipient_sha256,
  runtime_sha256, pilot_sha256. The helper and guard are separately
  reviewed, locally installed, protected Python source files. The helper
  must expose the already accepted inspection, health/dependency,
  stop/resume, native+relay snapshot and encryption functions. The guard
  must verify the existing private AI approval, credentials and idle
  ledger without invoking a paid provider. The operator validates
  these exact trusted local files before using them. Remote manifests
  can never select an executable or provide approval.
- Exact expected_revision (40 hex), expected_container (64 hex),
  expected_image (sha256 digest), reader (dedicated restricted account).

The trusted operator must independently attest the exact runtime
configuration fingerprint (capture_host.runtime_sha), private pilot
fingerprint, dependencies, native backup assumptions and receipt signer.
Do not place real paths, identities, digest values or approval in public
Git. Reprovision the protected configuration and exact recovery source
when the live revision or runtime configuration changes. Do not silently
renew an expired pilot, change credentials or relax an idle guard.

Only after explicit approval of the exact offline capture window:

    python3 -B -E -s -m ops.capture_host --config "$PRIVATE_CAPTURE_CONFIG" \
      --confirm-quiesce "$ATTESTED_LIVE_CONTAINER_ID"

The capture-only operator locks, attests, records durable STOP_INTENT
and original UTC time, stops only the exact application, performs the
existing native+relay snapshot, and resumes the same application in a
finally block. It verifies health and unchanged configuration/pilot before
sealing. Encryption, publication, and waiting for independent recovery
occur after resume. It requires the exact capture ID and a root-verified
matching signed ACK; it never equates publication with independent restore.
The approved helper owns the stop and backup operation deadlines.
The post-resume proof wait is bounded to 300 seconds; freshness is one hour.

Each attempt keeps a protected state journal and all existing recovery
points. A hard kill or failed resume may leave STOP_INTENT/QUIESCED/
NATIVE_CAPTURED; later attempts HOLD until the authorized operator
reconciles the exact container, dependencies and journal. Do not blindly
start an unknown container or edit a journal to evade that hold.
An ordinary snapshot failure still attempts exact resume; a proof or
publication failure after resume must not stop the application again.
This source does not install a capture timer, choose an outage window,
automatically retire old backups or perform a runtime switch. Periodic
fresh capture and release cutover require their own supervised acceptance.

## Explicit reconciliation of an empty interrupted capture

A QUIESCED journal with only its original state file (no native, sealed,
or other entries) remains HOLD by default. After separately authorizing
reconciliation, the local root operator can use:

    python3 -B -E -s -m ops.capture_host --config "$PRIVATE_CAPTURE_CONFIG" --confirm-empty-resumed "$CAPTURE_DIRECTORY" "$EXACT_LIVE_CONTAINER_ID"

The operator holds the existing release lock, verifies the same running
container and unchanged reviewed runtime/pilot, clean exit and Docker
stop/start timestamps after the recorded capture time, absence of the
named capture worker, empty inventory and unchanged original journal.
It creates a separate protected marker bound to the exact original
state digest and observed resume identity. It never rewrites the state,
starts/stops a container, or claims a backup, restore, or deploy approval.
A marker must remain exact and the directory empty apart from the two
journal files; any partial native data or other phase remains HOLD.
A distinct fresh capture authorization is required for another backup.

An externally pinned local snapshot helper must accept native root
formats 2 and 3 from the exact reviewed exporter; do not strip migration
history, replace the original relay with a later copy, or treat a failed
format check as a successful snapshot. Review and re-pin local helper
bytes separately from source CI. Do not mix backup epochs.

## Explicit reconciliation of a retained native capture

A separately authorized, already-running AI-off replacement of the same
image and revision may be reconciled only if the original stopped container
is retained with restart disabled, and the entire container configuration,
mounts and networks match apart from the approved AI mode/restart policy
and an equivalent image tag. This does not start either container.

The authorized root operator first reconstructs and independently restores
the original native/relay snapshot with its original capture time. Retain
the original protected state and native files. The protected
`reconciliation-receipt.json` in the capture directory records the
historical classification, original state digest, signed ACK digest,
snapshot ID, original/recovered container IDs, true independent verification,
the verified proof, and false deploy authorization. This is not a request
to fabricate a receipt.

Under the existing exclusive release lock, after reviewing the exact
replacement and receipt, run the reviewed installed operator:

    python3 -B -E -s -m ops.capture_host --config "$PRIVATE_CAPTURE_CONFIG"       --confirm-reconcile "$CAPTURE_DIRECTORY_NAME" "$EXACT_LIVE_REPLACEMENT_ID"

The operator repeats live and idle-ledger preflight, exact replacement
comparison, signature and evidence validation, native tree and relay
verification, then writes a separate protected reconciled-replacement marker.
It is idempotent only for identical evidence. Original journal remains
NATIVE_CAPTURED. Both capture and compatible-release journal scans recognize
only that exact bound marker; missing/tampered receipts, other incomplete
phases and invalid markers remain HOLD. No age waiver for new release
evidence: historical reconciliation does not supply a fresh capture,
authorize quiescence/deploy, or permit AI activation.

## Multiple explicitly trusted recovery revisions

During a compatible release or a migration rehearsal, both the old and
candidate exact source revisions may be needed. Provision them in separate
clean reviewed checkouts, with their own pinned dependencies, outside the
archive/restore writable roots. Retain the old checkout for rollback.

The worker still accepts the original single `--source` path. Alternatively,
the operator may install a private, root-owned, non-group/world-writable
JSON file beneath protected root-owned ancestors (for example
`/etc/velour-recovery/reviewed-sources.json`), readable by the dedicated
recovery account. Use a JSON object with 1–16 distinct exact 40-character
lowercase revision SHA keys and distinct canonical absolute source paths.
Set `source-map` in the private unit renderer configuration **instead of**
`source`. Review the generated unit, confirm paths and ownership, and
supervise a restart of the recovery scheduler separately.

The snapshot's exact revision selects only a preprovisioned allowlisted
checkout; it cannot choose a path, fetch code, invoke git checkout, install
dependencies, change the allowlist or expand its permissions. The worker
checks actual HEAD, clean tracked/untracked server and package files,
canonical non-symlink source path and disjoint writable state, including
when replaying an existing receipt. Missing, dirty or unknown revision
means HOLD. The host operator remains responsible for verified source
contents, reviewed dependencies, immutable executable installation and
private file permissions. Do not edit the installed source or map during
an active recovery. No production changes are performed by this worker.

## Supervised compatible application release

The compatible operator is a deliberately narrow option for an approved UI
release. It does **not** lower the original conservative risk classification.
It verifies the complete old-to-exact-main diff and identical Git runtime
tree for server, dependency files, Dockerfile and .dockerignore. Only the
four explicitly named public assets, reviewed private ops modules and
nonruntime documentation/tests can differ. Any unknown change, dependency
update, migration or backend change requires a separate release procedure.

Install the exact reviewed operator modules in a protected root-only
directory. Provide a root-owned private JSON config with exact keys
`capture_config`, `repo`, `ci_attestation`, `artifact` (absolute protected
paths), `target` (full reviewed SHA), `ci_run` (positive integer) and
`proxy_sha256` (reviewed Caddy file digest). The capture configuration is
the existing attested live container, pilot and backup configuration; the
repo is a separately provisioned protected Git checkout with both exact
commits and fetched origin/main. The operator must independently verify
the actual GitHub push run and install a protected CI attestation object
with exactly repository, revision, run_id, event=push, status=completed,
conclusion=success. This local attestation is not a GitHub signature; root
must obtain it from the trusted CI result, never from a remote snapshot.
The operator also checks current remote main and exact artifact identity
at each release boundary. Use a clean controlled root environment.

    python3 -B -E -s -m ops.compatible_host --config "$REVIEWED_CONFIG" --prepare-image

The build uses the attested local live image as the base, and a generated
context containing only the exact four public Git blobs. It has no RUN
steps, runtime credentials or mutable source checkout mounts. Verify base
layer ancestry, image config and asset hashes and retain the immutable
candidate ID in a protected artifact. No running application is stopped
during preparation. Run the same command without --prepare-image for
read-only preflight of the prepared candidate.

Before activation, ensure both exact source revisions are provisioned
on the separate recovery host, the scheduler is healthy and actual CI
is still green. Obtain explicit owner approval of this exact target and
the outage window. Never activate on a stale main or unreviewed digest.

    python3 -B -E -s -m ops.compatible_host --config "$REVIEWED_CONFIG" \
      --confirm-target "$EXACT_TARGET_SHA"

Under the existing exclusive release lock: create a stopped candidate
with identical config/mounts/networks, stop the exact old container,
capture native+relay data, encrypt and publish while writers are stopped,
wait up to 300 seconds for root-verified signed independent recovery,
then recapture and compare the entire native+relay evidence. Revalidate
target, image, old identity and proxy before switching. The outage
includes the proof wait and recheck, not just snapshot creation. Keep
the old image and stopped container; no destructive database restoration
or migration. Validate local/public health, exact assets, unauthorized
API access, private pilot and unchanged config before committing restart
policy. If a normal error occurs, stop the exact candidate before
restoring the exact old container with the original restart policy.
Unknown identity or ambiguous hard termination remains HOLD, requiring
manual reconciliation of the protected journal. Journal-write failure
must not prevent the immediate rollback attempt; never blind-retry.

The result is technical switch acceptance only. Real Telegram client
acceptance, post-switch exact capture configuration reprovisioning and a
fresh new-revision independent restore remain explicit operations. There
is no unattended production deploy, automatic schema rollback, periodic
app stop or deletion of earlier backups in this source change.

Compatible release smoke compares the immutable public asset files to exact
Git blobs and the HTTP HTML shell to the exact deterministic server-rendered
bytes (versioned local asset references and the previously attested entry-art
mode). The old shell must match exactly one trusted mode before stopping the
app. Arbitrary HTML normalization, changed mode, stale versions and altered
assets are not accepted. The remote main check retries only transport failures
within a bounded budget; a returned different revision immediately holds.
The protected rollback journal records the failed phase and a fixed,
redacted failure code, never arbitrary exception text or command arguments.

## Telegram archival replica (operator only)

Reuse the existing Velvet Telegram Storage forum and bot transport pattern,
not its database, encryption keyring, deletion policy or per-device media
relay. The backup topic must be a separately approved and pinned private
forum topic, never a character topic or General. Existing CMS envelopes and
independent recovery signatures remain unchanged. No token, real forum ID,
index, journal or snapshot belongs in this public repository.

Install reviewed code in a protected operator directory after exact-head CI.
Use a root-owned, non-writable-to-others private JSON config with exactly
`source_root`, `state_root`, `download_root`, `signers`, `token_file`,
`proof_root` (canonical absolute paths), `proof_user`, `proof_mode` (`ack`
or `local`), and `scope` (integer keys `bot`, `chat`, `thread`). The source,
state and destination trees must be separately provisioned; state and download
roots are owner-only. Config and token may be root-owned 0600 or readable
by an already authorized dedicated group, not world-readable or writable by
others. Token file contains only the approved existing bot token, never the
recovery key. Do not copy a production credential to another host without a
separate scoped access decision. The signer file is the existing trusted
independent recovery public signer file. For `ack`, proof_root is the existing
ACK directory and proof_user is its dedicated reader account; for `local`,
proof_root equals source_root and proof_user is the current recovery account.

    python3 -B -E -s -m ops.telegram_archive --config "$CONFIG" \
      --id "$SNAPSHOT_ID" --confirm-id "$SNAPSHOT_ID"

Only an exact previously restored CMS plus a genuine independent signed
receipt can be uploaded. It is split into at most 19 MiB parts for cloud Bot
API download compatibility. Every part is downloaded and hashed immediately;
only after all parts match is the index published and itself downloaded.
The state journal records send intent and accepted receipts before readback.
An existing journal, including a lost send response, is HOLD; do not remove
it to blindly retry. No remote messages, source files, snapshots or old
backups are deleted. The archive is verified at the byte level, NOT yet an
independent restore from Telegram. The local receipt contains exact index
SHA-256 and Telegram reference. Preserve it in a trusted, protected offsite
catalog independently of the forum; the index contains sensitive operational
metadata/file IDs, and a caption alone is not a trusted digest source.

For supervised recovery, obtain the exact index document from Telegram and
its trusted SHA from the archive receipt catalog, not from an untrusted
index/caption. Use an owner-private local index file and a separately
approved bot access route:

    python3 -B -E -s -m ops.telegram_archive --config "$CONFIG" \
      --id "$SNAPSHOT_ID" --confirm-id "$SNAPSHOT_ID" \
      --index "$PRIVATE_INDEX" --index-sha256 "$TRUSTED_INDEX_SHA"

All metadata, scope, order, message uniqueness, sizes and hashes are checked;
new reconstructed ciphertext is published only after verifying the original
signed proof. It must then go through the existing independent disposable
PostgreSQL/relay/media restore using the exact reviewed source revision. The
original proof is retained as `prior-signed-restore.json`, not reused as a
new restore receipt. No automatic periodic upload, credential provisioning,
topic creation, deletion/retention, or live recovery is authorized by this
code. A future scheduled worker needs scoped transport and supervised actual
Telegram upload + independent restoration acceptance first.

### Future recurring archival queue

`telegram_archive_queue.select_next` is the pure scheduling policy, not an
activated service. A separately reviewed protected catalog adapter must verify
the actual completed Telegram independent restore of the seed, pin its exact
scope and receipt/index, validate every durable archive state and index/receipt
and actual signed recovery evidence before supplying observations. Merely
finding an ACK file or a `VERIFIED` string is not sufficient. The planner
selects one oldest subsequent unarchived snapshot, waits for its independent
proof, and holds on ambiguous sends, stale entries or ambiguous capture order.
The uploader must revalidate the selected snapshot and use its existing lock
and intent journal. No automatic catch-up of pre-seed backups, no retry of
unknown sends, no retention or deletions. Do not enable a timer before a real
Telegram download/isolated restore and an explicitly authorized protected
worker/transport activation. This source slice does not implement a running
worker or grant authority to retrieve credentials, create topics or send.

`ops.telegram_archive_catalog` implements the read-only local catalog
preflight. It has no token field and cannot send. Use a protected operator
JSON file with exactly `source_root`, `state_root`, `signers`,
`seed_acceptance`, `proof_root` (canonical absolute paths), `proof_mode`,
`proof_user` and `scope` as in the archive operator. The separately
provisioned protected seed acceptance must contain exactly `format`
(`velour-telegram-seed-acceptance-v1`), `id`, `scope`, `index_sha256`,
`retrieval_proof` (base64 of a fresh signed independent restore receipt),
and `origin` (`operator-attested-telegram-retrieval`). Never generate this
record from a prior receipt alone: the trusted operator must have observed
actual Telegram retrieval and independent restoration of those bytes.
The signature validates archive identity, not retrieval provenance. The
planner verifies the new proof and requires a later verification timestamp
than the original indexed proof.

    python3 -B -E -s -m ops.telegram_archive_catalog --config "$CATALOG_CONFIG"

Only an existing private archive lock is opened, shared/nonblocking. The
catalog checks exact journals, index and receipt hashes, source ciphertext,
signed proofs and seed binding, then verifies at most the selected next
snapshot. Unexpected/partial directories, missing source or ambiguous send
state hold the queue. First implementation deliberately retains every
cataloged source snapshot and caps full verification to 64 archived states
and 64 GiB of ciphertext hashing per pass; exceeding either bound requires
review of retention/catalog design. It does not prune or skip entries to
satisfy the cap. `READY` is a plan with `send_authorized:false`, not a
permission or upload receipt. No running worker, credential provisioning,
production activation or timer is included.

### Recurring single-pass worker (not installed or enabled)

`ops.telegram_archive_recurring` shares the existing exclusive archive lock
across catalog validation, candidate selection, fresh proof verification and
the existing durable send journal. It does not construct its transport on
IDLE or HOLD, and sends at most one snapshot per pass. The ordinary
single-shot archive retains the same exclusive lock. The recurring worker
requires the catalog config above plus `token_file` and `activation_file`
(canonical absolute protected paths). Token provisioning is explicitly out
of scope: use only an independently authorized, already provisioned scoped
transport credential; never extract one from another service or transfer it
between hosts to enable this worker.

The protected activation record has exactly `format`
(`velour-telegram-recurring-v1`), `scope`, `config_sha256`, `seed_sha256`,
`accepted_seed`, `not_before`, `expires_at`. Both digests are over exact
protected file bytes. UTC times use `YYYY-MM-DDTHH:MM:SSZ`; the activation
window must not exceed 30 days. This is a conservative preparation policy,
not an existing owner-approved live schedule. The activation authorizes
initiation of a single bounded pass within its window; an already initiated
pass follows the existing upload operation budget and journal semantics.
A separate operator must attest actual Telegram seed retrieval and fresh
independent restore before provisioning activation. No code generates an
activation record or a seed attestation automatically.

The future protected service entrypoint is:

    python3 -B -E -s -m ops.telegram_archive_recurring --config "$RECURRING_CONFIG"

No timer or service is installed by this repository change. A successful
pass reports byte-verified remote archive, not fresh independent recovery
of each newly uploaded snapshot. No deletion, credential extraction,
permission changes, or automatic retry of an ambiguous upload. The catalog
bounds and requirement to retain source snapshots still apply. A live
schedule and resource limits require separate operational review and actual
Telegram acceptance.

### Separate Telegram retrieval handoff (source only)

`ops.telegram_handoff` prepares a narrow ciphertext-only handoff. It does
not install an SSH endpoint or alter the existing `offsite.py serve`
command, keys, authorized_keys, firewall, permissions or running services.
The caller must separately approve and attest the authenticated transport,
private retrieval root populated by actual Telegram retrieval, distinct
export root, destination scope and exact snapshot/index pin. Hash equality
and the prior independent signature alone do not prove Telegram provenance.

`publish` validates the verified archive journal against the separate
retrieval tree, copies only six allowlisted files, revalidates the full
index, ordered ciphertext parts, original signature and metadata before
publishing a new immutable export directory. Existing exports are never
replaced. The separate export is group-readable only for the specifically
approved reader; this source change does not authorize or provision that
access. `serve` accepts only `telegram-get SNAPSHOT INDEX_SHA256 FILE` for
its exact independently configured pin. No listing, arbitrary path,
credential, ACK or legacy export fallback is provided. `pull` uses an
already authenticated bounded transport callback, receives into a distinct
private tree, checks exact index, scope, ordered bytes and original proof,
and publishes only on success. A pre-existing destination is HOLD. No
fresh restore receipt is generated: a separately authorized independent
restore still must be performed on the received bytes.

Do not connect this module to the existing forced SSH command without a
separate scoped access decision and production review. The live route and
pin provisioning remain explicit prerequisites. The current independently
transferred manual drill is not automatically executed by this module.

#### Protected handoff operator

The source-only CLI `ops.telegram_handoff_operator` wraps the above protocol
in role-specific root-owned configuration and a separate protected grant.
It does not provision either file or install any transport. An independently
approved scoped authenticated route is a prerequisite; the existing forced
command is unchanged and does not accept `telegram-get`.

Each config has role, effective UID, snapshot ID, exact index digest, scope,
and an absolute grant-file path. Only the role-specific additional fields in
`ROLES` are allowed. Publication requires root and an approved dedicated
reader group, serving and pulling require explicitly pinned non-root UIDs.
Grant format `velour-telegram-handoff-grant-v1` binds the exact configuration
bytes, role, UID, snapshot/index/scope and a UTC time window of at most 24
hours. Missing, mismatched, future or expired grants fail closed. Grant
checking is an admission check for publication and serving (not an in-flight
revocation mechanism); the separately reviewed endpoint must enforce a
bounded execution timeout. Pull rechecks the grant before each fetch and
bounds the combined transport time to 30 minutes or the remaining grant
window, whichever is shorter. Final local byte/signature validation may
complete after the last transfer. No permission changes, credential copies,
route fallback, automatic retries, restore execution or activation are
performed. Only a separate independent restore can issue a fresh receipt.

#### Fixed endpoint entry and reviewed cutover

The exact-route planner and fixed entrypoint are source-only. The entry
must be installed from a reviewed revision in a new root-owned protected
source tree, with trusted package files and no writable or symlinked path
components, and invoked directly with the fixed interpreter under the
existing dedicated reader identity. The adjacent root-owned route.json
contains precisely the fields accepted by telegram_handoff_route.plan.
The serving config and grant must be root-owned and readable only by the
approved reader. The pinned legacy file remains unchanged. No token is
read by the endpoint. Legacy requests keep their original handler and
bounded timeout; rejected Telegram requests never fall back to legacy.

Operational cutover checklist (separate owner-supervised transaction):

1. Record exact reviewed revision/tree, source hashes, reader UID/GID,
   original forced-command identity and digest, application health and
   the existing recovery service/timer status. Confirm the snapshot and
   Telegram index digest independently; use the protected, actually
   retrieved tree rather than ordinary offsite export bytes.
2. Stage protected source and exact-pinned publication/serve/pull
   configurations and separately approved grants. Publish to a distinct
   root-owned export; only the approved reader may read the six files.
   Do not change the existing source/state/download directories or their
   permissions. Validate the candidate endpoint under the intended reader
   identity in isolation before touching the active route.
3. Review the exact forced-command-only replacement, preserving the
   complete existing key, source restrictions, no-forwarding and
   noninteractive restrictions. Require a unique exact match of the
   original command and a compare-before-write digest of the original
   authorization file. Hold on any drift. Preserve a root-private exact
   rollback copy, its digest and original file metadata. Atomic activation
   and rollback must be performed only through an authorized host operator.
   Never add a key, broaden an existing restriction, edit global sshd
   policy or restart SSH for this change.
4. Before declaring acceptance, test the actual CI-2 identity: existing
   list/get remain functional, existing signed ACK acceptance is preserved
   without replaying or fabricating a receipt, the one exact Telegram pin
   succeeds, all invalid names/indexes/snapshots and shell requests fail.
   Verify the independently received ciphertext and prior signature.
   Failure or unknown outcome means HOLD and revert only the exact route
   transaction; do not retry an uncertain permission mutation.
5. Rollback restores the exact original forced-command authorization bytes
   and metadata after verifying the installed version is still the expected
   one. Verify the original digest, baseline read operation, service and
   application health, and denial of the new route. Retain all archives and
   proof material. No new restore claim, automatic scheduling or deletion.

The planner exposes the exact legacy and replacement argument vectors and
rollback vector. It does not install or modify authorization files.
This repository change does not constitute a live cutover or acceptance.

#### Recurring unit preparation (not installed)

The source-only unit renderer accepts a separate neutral operator JSON
with exactly source, config, state, activation, seed (absolute canonical
paths) and interval_minutes (15 through 1440). It emits a service and
timer plus explicit false installation/enabling flags. It performs no
credential access and no production mutation. The proposed interval is
30 minutes after completion; choose the live interval separately.

The existing root archive operator identity is retained. The unit
restricts writes to the archive state tree and private temporary files,
uses a bounded oneshot, no service restart, and retains only
CAP_DAC_READ_SEARCH for reading the existing private ACK directories.
This is not a network egress sandbox or a claim that the root process
cannot read other protected host files. Review actual host paths and
network confinement before live installation.

Before installation, verify the reviewed source and the actual worker
configuration against the rendered state/seed/activation paths, existing
scope, protected token path and proof root. These must not overlap the
writable state. Check the real systemd version and resource policy;
verify unit syntax and demonstrate the service sandbox with neutral
fixtures. Actual fresh independent Telegram restore evidence and a
separate protected activation are mandatory; mere file existence is
not acceptance. The worker itself verifies the exact seed and activation
digests and timestamps before constructing its transport. Missing or
expired authorization must not send. Do not generate fake acceptance.

No timer enable or start is authorized here. Rollback of a later
approved installation is to disable the new timer, allow an already
started bounded pass to finish (or hold ambiguous journal state if
interrupted), and remove only the new installed units after review.
Never remove archive journals, snapshots, credentials or existing
recovery units. No automatic replay of ambiguous sends. This renderer
does not implement periodic capture, future snapshot handoff grants,
independent restore, or renewal of activation.

## Presentation recovery policy core (#326; not installed)

The existing `locked_release` / host CLI remains conservative: it always
captures fresh quiesced data and waits for independent restoration. The separate
`locked_presentation_release` source API shares its approval, lock, identity,
candidate, journal, smoke and rollback lifecycle. It is eligible only for a
verified stylesheet-only runtime diff; backend, build files and dependencies
must remain identical. It never takes a fresh snapshot or waits for a new
remote restore during the cutover. It does not import data or migrate schemas.

A trusted local operator must provide the protected ordinary capture journal
for the exact current revision and container. The verifier requires phase
VERIFIED, exact original capture timestamp and sealed/published evidence,
unchanged archive bytes and the actual independently signed ACK. Maximum age is
24 hours from capture, not ACK issuance. Both before candidate creation and
after quiescence immediately before switch, verify the same proof and independently
attest the current schema/storage epoch. The capture must be strictly newer than
that epoch. A backup taken before an additive migration, a reconciled historic
capture, stale/missing evidence, an ambiguous activation journal or a changed
epoch is not sufficient. Neither a Git revision alone nor an operator-entered
timestamp establishes the schema epoch. Both release paths now reject unfinished
server-release journals, including additive activation journals. The protected latest
release journal completion timestamp is an additional conservative lower bound.
This initial slice requires a capture of the exact current container; reuse
across successive container revisions needs separately verified lineage.

The same transaction also supports the explicitly approved
`compatible_ui=True` mode for the four reviewed UI assets, with an unchanged
backend/build tree and known nonruntime-only additions to the diff. It
requires paired old/target no-op observations from the same quiesced
database, twice, and an exact approval binding distinct from CSS-only
presentation or fresh recovery. It reuses the same recent signed ordinary
capture with the same epoch and journal bounds, without a new snapshot,
encryption or restore wait in the release transaction. Missing/mismatched
observations, backend changes or unknown paths HOLD; no automatic fallback.
Server changes still need demonstrated data-format and rollback compatibility,
not just a no-op schema result.

This is a source-only API, intentionally not exposed by the host CLI. The caller
must bind the epoch to a durable, complete migration/storage ledger and a read-only
schema attestation; do not supply a constant, an untrusted request timestamp,
or infer the epoch from the last successful release. Until that integration
has been reviewed and accepted on the actual private hosts, use the existing
conservative release procedure. No new permission, remote command mechanism,
or CI-to-production access is introduced.

## Short-lived exact release approval (#326)

The source-owned compatible host adapter supports a protected approval-file
mode for the existing fresh-quiesced-recovery release transaction. A read-only
`--describe-approval` preflight returns the binding (identities and hashes,
not private configuration). The trusted local owner must separately review
the exact binding and create a private root-owned JSON file with exactly
`format: 1`, a unique 64-lowercase-hex `nonce`, canonical UTC `issued_at`
and `expires_at` (maximum one hour apart), and that exact `binding`.
Use `--approval-file` with the protected absolute file path in the reviewed
operator, not an externally supplied command or public CI payload.
This is a local filesystem trust boundary, not a remote signing service.
The binding includes live/target, old container and candidate image, CI
run and attestation digest, plan, immutable artifact and complete release
and capture configuration digests. The same lock and protected release
journal consume the nonce before candidate creation; expiry, configuration
drift, revocation/replacement and re-use, including after rollback, fail
closed. Re-read the approval immediately before switch; do not renew or
replay it automatically. All independent restore, quiescence, image,
rollback and smoke requirements remain unchanged. Preserve prior journals.

Legacy explicit exact-target supervision remains available; this source
slice does not install or activate a new operator, grant permissions, add
a remote trigger, or authorize schema writes. Recent-capture and
schema-changing routes still need separate integration and acceptance.

The protected approval-file route now uses policy `compatible-fresh-schema-v2`.
After cleanly stopping the exact old runtime, the reviewed candidate image runs
only the fixed offline schema-plan CLI as node, with no network, read-only
root filesystem and exactly the existing private PostgreSQL socket and password
file projected read-only. No application or provider environment is forwarded.
The result must be a true no-op with a reconciled journal. It is checked before
fresh capture and rechecked immediately before switching; a different digest,
pending migrations, unknown layout, or missing ledger holds and resumes the
unchanged old runtime. The journal binds the schema-plan digest.
Previously issued v1 approval files are not accepted by v2. The explicitly
supervised legacy path is unchanged. This is not a schema-writing operator;
a schema-changing or reconciliation release remains separately governed.

The reviewed presentation transaction also accepts the paired protected
approval and quiesced schema-check callbacks. It binds the exact signed
recent recovery proof (including journal and schema-epoch boundary) into
the approval plan digest using the distinct
`compatible-presentation-schema-v1` policy. Both gates are mandatory for
this approved route. Schema no-op is rechecked while stopped, and a
changed proof, approval or schema rolls back without a candidate switch.
No new full backup is taken within the transaction. This is a callable
transaction contract; the host CLI still exposes the fresh route only.
A trusted current schema/storage epoch acquisition and the exact installed
adapter must be reviewed before exposing the presentation CLI route.

## Versioned release operator staging and fixed local launcher (#326, source only)

`python3 -B ops/release_operator.py stage --repo <reviewed-checkout> --revision <exact-commit> --output <new-staging-directory>`
materializes only the fixed operator modules from exact regular Git blobs
and produces a deterministic manifest, including the reviewed bootstrap hash.
It neither installs nor approves anything. A separately authorized host
operator must review the exact revision and manifest digest, install the
bootstrap at `/opt/velour/bin/release-operator.py` and the manifest/modules
under `/opt/velour/release-operators/<revision>/` as root-owned files without
write bits, with protected ancestors. The root-private trust file
`/etc/velour/release-operator.json` contains exactly format 1, revision and
manifest_sha256. These paths are proposed installation targets, not a claim
about current production. No automatic trust from GitHub main or CI.

Use the reviewed installed bootstrap with isolated Python
(`/usr/bin/python3 -I -B -S /opt/velour/bin/release-operator.py audit`) for
a read-only source audit. The `describe` mode invokes the existing protected
approval description with the fixed `/etc/velour/release-request.json`.
Only after separate exact-target approval has been created at the fixed
root-private `/etc/velour/release-approval.json` may the owner use the same
command with `activate`. The launcher verifies the approved bundle, rejects
extra modules and drift, and delegates to the existing protected
`compatible_host.py --approval-file` route with a fixed environment. It
does not create/renew approval, accept arbitrary executable/target arguments,
install a service, modify permissions or contact a host in CI. The existing
transaction lock, one-time nonce, fresh quiesced independent recovery,
schema no-op, health and rollback checks remain mandatory.

Installation, actual host paths and independent verification of the trusted
bootstrap remain separately governed. This is not a migration-capable or
recent-capture operator; no live acceptance or faster release is claimed.

### Fixed internal migration transport (source only)

The distinct ordered server transaction passes its exact protected journal
and approval receipt to the host advance callback. The probe checks the
root-private journal directory, durable MIGRATION_INTENT, live and candidate
identity, plan digest, exact counts, fresh recovery identity and approved
receipt before dispatch. It records a deterministic named worker and durable
MIGRATION_DISPATCHED before invoking a fixed reviewed Node program. No
operator-supplied SQL, source code, environment, command or credential value is
accepted. Only the existing private socket and password file are projected
read-only into a non-root, networkless worker with no added capabilities or
restart policy. The ordinary compatible probe remains no-op-only.

The program invokes the reviewed atomic advance bridge, checks counts before
DDL and returns bounded receipt metadata. Independent final readback still
occurs in the enclosing migration transaction. A lost worker response is
potentially post-commit: retain its deterministic identity in the journal,
do not dispatch again, and require supervised reconciliation of the worker,
DB session and actual schema. Post-mutation host HOLD verifies both exact
container configurations, disables restarts, stops those containers if
running, and never starts, renames, deletes or restores either container.
This does not prove a particular host or migration is safe to activate.
The concrete server eligibility/artifact/compatibility adapter, protected
activation integration, exact independent rehearsal and real recovery proof
remain required. No installation or live operation is authorized here.

### Protected ordered server release adapter (source only)

The versioned operator now has separate, fixed `server-describe` and
`server-activate` source routes. These use root-controlled server request
and approval files, not the existing compatible release files. The trusted
bootstrap must be separately reviewed and installed before either route is
available on a host. No installation, approval issuance, signer changes or
privilege changes occur through these routes.

The server adapter requires exact current main and protected push CI receipt,
unchanged dependency/build contract for this narrow image-overlay route,
regular Git blob identities and SHA-256 for the complete copied runtime
inventory in both images, single-layer ancestry and unchanged image config.
It independently checks the candidate catalog and the signed expected
prefix/suffix, counts and target schema before stopping writers. Unexpected
runtime paths, removed files, dependency changes and catalog drift HOLD.
The signed exact-images rehearsal must additionally attest no modification
outside the reviewed runtime delta; runtime inventory hashing alone is not
a complete filesystem/layer forensic examination.

The root-protected rehearsal envelope requires an actual independent
rehearsal with exact old and target image IDs, source tree, old runtime
config, artifact digest, checked migration plan/counts, final schema,
retained evidence digest, tested old/new runtime, prewrite rollback,
postwrite HOLD, isolated restoration, media/relay integrity and ACL/AI-off
checks. Verify its signature with the existing configured trusted recovery
signer in the distinct `velour-server-rehearsal-v1` namespace, within 24h.
An ordinary backup ACK is insufficient; fixture keys/receipts are never live
evidence. Whether the real signer policy permits this namespace must be
verified separately, without relaxing it. Rehearsal production and review
of retained evidence are separate from signature verification.

The server-specific protected approval binds the entire compatibility
report, exact plan/counts, artifact, CI and configuration. Activation invokes
the existing locked server transaction with the concrete signed fresh-capture
publish and re-verification callbacks; no legacy shortcut or compatible
fallback. Exact independent rehearsal, fresh live recovery, installed
operator trust and explicit protected approval remain mandatory before
production activation. Source tests are not live acceptance.

### Independent native migration rehearsal worker (#326, source only)

The separate `ops/server_rehearsal.py --request <protected-request.json>`
worker is intended for the dedicated non-root recovery operator, using a
root-owned non-secret request with exact keys `format` (1), `target`,
`handoff`, `native_root`, `signers`, `source_map`, `work_root`, `pg_bin`,
`pg_share`, `node`, `pg_lib`, `image_artifact`, `ci_attestation`. Optional
paths are explicit nulls. All non-null paths are absolute and canonical.
The ordinary recovery timer and installed release bootstrap are unchanged.
The worker is not installed or authorized by this source change.

An independently accepted native handoff contains only `manifest.json`,
`backup-evidence.json`, `signed-restore.json` and `native/` (one native
bundle and the relay journal). Alternatively the root-reviewed request may
reference existing signed snapshot metadata and a separate, already stopped
restore's `r-*/raw` native directory. It verifies the ordinary independent
SSH signature, exact metadata, age, native tree and relay, and refuses an
active restore or an overlapping writable root. It never reads ciphertext,
decryption keys, signing keys, Telegram or production connection settings.
The original handoff stays read-only. Only a fresh private PG18 cluster and
reviewed Node22 binaries are used, with a new socket and database role and
no TCP listener. Both source revisions must be independently reviewed in
the existing protected source map. The worker re-exports before and after,
checks old runtime/health, anonymous ACL denial and AI-off, rejected plan
and counts without writes, actual ordered advance and stale replay, target
runtime, old incompatible layout rejection, every prior table/media byte,
sequence and relay digest. The read-only HTTP probe exercises ephemeral
author/reader sessions, canonical reader write denial, current-role revocation,
and restricted-album visibility when an applicable restricted album is observed.
It does not create stored sessions or use real personal identities. After
exact preservation is established, the fixed target probe provisions two
generated identities in the disposable copy only, verifies scope binding,
cross-workspace denial, reader revocation and canonical role restrictions,
and re-exports every prior scope to verify byte identity, media and migration
ledger preservation. It refuses collisions or insufficient workspace capacity.
The resulting personal HTTP evidence is explicitly marked as generated identities
on the isolated copy; no actual user session or signed acceptance is implied.
The synthetic serial-restore test independently exercises the same ACL contract. The new cluster is stopped before evidence is
emitted. Private evidence/staging remains for operator-controlled retention.

If existing approved local Docker authority and both immutable images are
available to that recovery operator, a paired root-owned non-secret
`image_artifact` and `ci_attestation` enables the optional exact-image route.
It checks exact Git runtime inventories, image config/ancestry and actual
saved overlay bytes (including diff ID, modes and unexpected entries).
Traditional Docker image IDs bind the exact configuration JSON digest;
containerd-backed Docker image IDs bind the OCI manifest digest. In the
latter route the selected archive index descriptor must match the inspected
immutable image identity and the verifier follows and checks every manifest,
config and layer digest, size and legacy mapping before checking the
uncompressed reviewed overlay. Neither route accepts a mismatched identity.
The worker then
runs the same fixed checks inside those images against only the newly made
socket and selected private disposable mounts. Docker transport is fixed to
the local socket; no grant, sudo, host network, production bind or Docker
socket is projected into the workers. Each Docker helper is explicitly
created under a unique retained journal identity, inspected for immutable
image, isolation and exact mounts before start, then removed by its verified
ID only after exit verification. Timeout, conflicting identity or unverifiable
cleanup retain HOLD evidence; a hard-killed supervisor or unavailable daemon
requires independent reconciliation, never blind replay. With both fields
null the result is source-runtime evidence only; it is not exact-image acceptance.

The output is deliberately `unsigned-rehearsal.json`, kind
`unsigned-native-source-rehearsal`, with `deploy_authorized: false`, not an
accepted server-release compatibility envelope. The installed release
operator cannot accept it as a signed proof. Independent operator review of
actual image execution, retained evidence, release-host hold/rollback and
role-level ACL checks, and existing signer namespace authority remain
required before issuing a separately governed signed report. No new keys,
privileges, signing service, activation or production mutation are part of
this worker. Never use fixture receipts as operational evidence.

Unit fixtures are included in the existing compatible-release wrapper.
`test/server-rehearsal-native-fixture.py` is a developer-only integration
harness that generates a neutral old-revision database and fresh fixture-only
signature, exercises the full native worker on a separate local PG18 cluster,
and never reads installed recovery credentials or a real archive. It requires
explicit reviewed old/target public checkouts with the same dependency lock,
local PG18/Node22 binaries and a private work parent. Source-only test evidence
is not independent release acceptance.

### Rootless exact-image transport (#326, source only)

On an independently approved recovery host, the optional
`ops/rootless_rehearsal.py --request <root-protected-rootless-request.json>`
uses the **same** native execution and exact-image verifier. The outer
process must run as the existing dedicated UID/GID 1000 in the initial
user namespace and in its already delegated user-manager scope. Root-owned
non-secret configuration has exact keys `format` (1), `operator_revision`
(the reviewed checkout providing this tool), `request` (the existing
protected paired-image rehearsal request), `docker_bin` (reviewed
root-owned Docker/containerd/runc directory), `base_archive`,
`target_archive`, `base_sha256`, and `target_sha256`. Both archives
must be private regular files in the recovery user's home. Use only a
reviewed, already provisioned RootlessKit, user manager and subordinate
UID/GID range. No installation or new delegation is performed.

The host validates the original signature/native bytes, protected source
map, exact Git/CI and image artifact before entering RootlessKit. It
copies only the verified detached native bundle, relay, public tool/code
bytes and bound image archives into a new private stage. The namespace
launcher validates the actual two-range UID/GID mapping and mount
identity, binds only that stage under a private short /run path, masks
the original recovery home, and maps only the disposable native/work
directories to node UID/GID 1000. The namespace binding is a digest of
host-prepared inputs, **not** a substitute for host-root metadata trust.
The daemon is a fresh rootless containerd image store in the private
namespace, no bridge, no host socket or runner daemon. The mapped worker
uses the same immutable-image and overlay checks, isolated PG Unix
socket, fixed offline commands and verified worker cleanup, including
memory and CPU limits. No original archive, key, production connection
or Docker socket is projected into the application containers.

The outer host revalidates the original protected request, exact
operator checkout, source and signed handoff after the disposable
daemon exits. The stage retains a bounded unsigned receipt, input
binding, attempt journal, and private evidence. A failed or interrupted
attempt is HOLD/reconciliation input, not authorization to retry or
deploy. The `rootless-result.json` receipt is deliberately unsigned;
independent review, operational hold/ACL evidence, and existing
separately governed signed release approval remain mandatory.
No source-only or neutral smoke result satisfies that approval.

### Ordinary recovery source equivalence (#326)

The existing protected map remains the only source of executable trust.
For ordinary recovery a snapshot revision absent from that map may use an
already registered, unchanged checkout only if its exact commit is already
available in that local Git object store, is a descendant of the reviewed
checkout, and the complete server/build/dependency-lock regular-file tree
is identical. Only known UI or non-runtime differences are eligible. No
checkout, automatic fetch, installation, key access change or new signing
authority is introduced. Exact map entries take precedence and fail closed
if dirty; unknown/missing commits and changed recovery inputs still HOLD.
The restore independently checks equivalence before and after the restore,
retains the actual reviewed source and snapshot identities in private evidence,
and keeps the original signed snapshot receipt contract. Explicit migration
rehearsals still require the exact reviewed source. New backend code still
needs review; do not infer general authorization from equivalent recovery
inputs. This requires an accepted update of the existing recovery worker,
not a new service. Existing installed recovery behavior is unchanged by
source merge alone.

### Protected prepared-artifact reuse preflight (#326)

The existing server host adapter has a read-only `--describe-reuse ORIGINAL_CI`
mode with its existing protected configuration. The request names current
main and its exact successful push CI; the artifact keeps the original build
revision, original CI and original immutable image ID. ORIGINAL_CI is the
original protected successful push receipt. The preflight compares complete
Git application inputs, original source tree and runtime hashes, exact
current base and candidate image bytes/configuration, and both protected
CI receipts; it rechecks the remote main and protected inputs before emitting
a non-authorizing reuse-candidate report. This does not transfer a signed
migration rehearsal or waive existing activation/overlay evidence. No
image rebuild or relabel, snapshot, signing, release, approval issuance,
new permissions or production change is performed by this mode.
The installed bootstrap and activation routes are unchanged; this is a
reviewable host-adapter capability, not a live autonomous release mechanism.

### Existing launcher delivery entry (#326; source only)

The same fixed protected launcher exposes two non-authorizing modes:
`delivery-plan` checks the existing compatible request, exact running
container, exact current main and protected successful CI, then reports
the actual live-to-main source classification before reading any image
artifact or initiating capture. A source-only result requires no application
build or activation. Outstanding runtime changes relative to the deployed
baseline remain visible even after tooling-only merges.
`server-reuse` uses the existing server request and a fixed protected
original build CI receipt at `/etc/velour/server-original-ci.json` to
invoke the already reviewed read-only artifact reuse adapter. It neither
creates this receipt nor approves a deployment. Both modes retain the
verified bundle and fixed sanitized environment; no user-selected paths
or commands are accepted by the launcher. The existing activation and
approval routes are unchanged. This source slice does not install a new
bootstrap, grant authority, establish the storage epoch, or enable the
fast UI/server activation path. That operational acceptance remains
required; do not generate or assume missing evidence.

### Reuse of an exact prepared migration artifact (#326)

The existing protected server request may include an optional `original_ci`
path to the original protected successful build-revision CI receipt.
`target` and `ci_run` in the request still identify current main and its
successful push CI. The immutable image, container revision label, migration
target, original artifact and independently signed rehearsal continue to
identify the original build revision. The release adapter recomputes complete
runtime/build equivalence against current main, validates both CI receipts,
verifies the original signed rehearsal and exact images, and binds current
CI and the full protected request to the one-time release approval. A changed
main, original receipt, signed proof, runtime input or image fails closed.
The existing quiesced backup, independent restore, migration, rollback/HOLD
and smoke gates are unchanged. This option does not authorize or transfer an
independent rehearsal, install an operator, or permit a new data mutation.
The normal exact-current request remains unchanged.

## Reviewed legacy UI projection (exceptional first cutover, #326)

The protected compatible request may contain a distinct reviewed projection
identity (exact PR, tested merge, current main and both successful CI runs).
The candidate must be a direct child of the actual live commit; the tested
PR merge must have exactly the live and candidate parents and the same tree.
The protected operator checks GitHub's fixed PR head/merge refs and current
main, the protected exact CI attestations, and complete unchanged backend/build
inputs. All public assets must exactly match reviewed current main. The review
commit must already be an ancestor of current main: integrate its lineage
through a reviewed source-only merge retaining main content, never relabel the
image, repoint main, or squash away that ancestry. Keep the PR evidence
available until the exceptional cutover is accepted. No arbitrary branch or
command, build fallback, or legacy explicit-confirmation route is eligible.

The existing artifact fields are extended only for this policy with the
reviewed OCI overlay receipt. The protected preflight verifies actual saved
OCI bytes, layer ancestry, file inventory/ownership/content and config; the
immutable identity is rechecked at every gate. The source-owned legacy probe
runs the existing legacy runtime inspector and pinned structural fingerprint
algorithm on both exact images against the same stopped database, twice.
Both known unversioned canonical layouts and the exact personal/registry
fingerprints are required; unknown layout, competing DB sessions or a
versioned ledger HOLD. The distinct report and journal do not claim a
versioned migration no-op or reconciliation. No DDL or migration is dispatched.

The existing fresh quiesced backup, encrypted publication, independent signed
restore, unchanged-data recheck, one-use exact approval, lock, ACL/health/pilot
smoke, and data-preserving code rollback remain mandatory. A distinct
compatible-reviewed-legacy-ui-v1 approval cannot be reused in another policy.
The recent-capture fast path is not a fallback when durable storage/schema
epoch evidence is missing. This exceptional route does not establish that
epoch or accept the full migration release. Before operational acceptance,
also verify that ordinary independent recovery can resolve the actual candidate
revision using the existing protected source map or reviewed source equivalence.
No installation, live mutation, or automatic approval is granted by this source.

### Compatible server no-op route (#326)

The fixed `server-describe` / `server-activate` modes retain the protected
server request, exact CI, immutable image, runtime inventory, signer and
one-time approval. A distinct `velour-server-noop-rehearsal-v1` signature
namespace binds a report whose expected plan is a verified no-op, whose
counts are [0,0], and whose checks include old runtime after target writes
and release-specific authorization. It is not interchangeable with a
migration report or a restore ACK. The corresponding approval policy is
`server-fresh-compatible-noop-v1`.

The protected transaction compares paired old/target read-only schema plans
while quiesced, binds and rechecks independent recovery, approval and image
evidence, and never invokes the migration executor. Failures use the
existing rollback transaction; this route is ineligible if the old runtime
cannot safely read new writes, including ACL-sensitive content formats.

The existing isolated rehearsal automatically branches on the observed
schema plan. For no-op it validates both catalogs and reads, creates the
existing generated personal fixtures with the target, reopens the old
runtime against the same disposable database and verifies unchanged exports,
then reopens the target. It emits unsigned evidence only; a generic
personal readback is not release-specific authorization proof. Independent
review of the exact change and its postwrite ACL is still mandatory.
The rehearsal does not issue the new signature or approve activation.

This source slice retains a fresh independently restored recovery point.
The epoch-bound recent-recovery integration and automatic protected
request/artifact preparation are separate unfinished #326 work. No
operator installation or live release is implied.

For the unprivileged discovery step, run
`python3 -B -m ops.release_candidate --repo <reviewed-checkout> --live <observed-live-sha>`.
It selects the latest exact-current-main push run for the fixed CI workflow
(rather than an older successful attempt), verifies all six receipts and the
gate with the existing parallel verifier, and rechecks main, run and source
scope. Output is an unprivileged proposal, not a protected attestation.
Missing/expired receipts, a newer unsuccessful run, unknown source or stale
main fail closed. No files are written and no activation is called. The
protected host still needs independent live identity, exact artifact,
compatible rehearsal and an actual owner approval.

### Forward-only no-op and protected preparation (#326)

A no-op schema does not imply safe downgrade after the target begins writing.
The distinct signed `velour-server-forward-noop-rehearsal-v1` report must attest
the actual incompatibility, exact paired images, target postwrite ACL and
restart, and forward HOLD rehearsal. Its separate approval policy is
`server-fresh-forward-noop-v1`. No schema execution occurs. The transaction
can roll back before durable `FORWARD_SWITCH_INTENT`; after that intent,
startup may have written data even if the Docker response was lost. Any
failure preserves the journal as `SERVER_FORWARD_HOLD`, disables restart and
contains the exact old and new containers. No old-runtime resume, restore of
an earlier snapshot over new writes, or automatic fallback. A subsequent
release is blocked until explicit supervised forward recovery. Normal
compatible-no-op rollback and ordered migration routes remain separate.
The generic neutral readback rehearsal is not a signature or a substitute for
this release-specific evidence.

The versioned bootstrap adds a fixed `server-prepare` mode. It consumes only
root-protected `/etc/velour/server-next-ci.json` in the existing exact-main CI
attestation format. The existing server request supplies protected host paths;
its old target/CI/artifact are not reused. Under the existing release lock it
checks journals and live identity, fetches only fixed public main into the
protected mirror, and builds an immutable single COPY overlay from exact
changed Git blobs. Both image inventories/configurations and the saved layer
are verified; target/source/CI/live inputs are rechecked before the protected
request is atomically replaced. Existing artifacts are never overwritten.
A partial preparation requires supervised reconciliation, not a blind retry.
This mode does not stop the app, change schema, sign a rehearsal, write an
approval, or activate. The independently trusted CI producer that populates
the fixed next-CI file, post-acceptance capture-config refresh, actual signed
release-specific rehearsal and host acceptance remain separate work. The
unprivileged proposal is NOT accepted as that protected CI attestation.

### Trusted automatic preparation and accepted capture successor (#326)

The fixed `server-prepare-auto` mode uses the manifest-verified local
implementation of the existing parallel CI receipt verifier. It fetches only
the public main ref into the protected source mirror and independently
retrieves the exact latest successful push run and six lane receipts, including
the gate. The optional credential is an already separately provisioned,
root-protected, repository-scoped read-only GitHub Actions credential at
`/etc/velour/github-actions-read.token`; the host must have the trusted
`/usr/bin/gh` binary. No credential is created by the operator. Credentials are
not placed on the command line, in requests, receipts or CI. Only fixed GET
endpoints are admitted. A missing credential/binary, unverifiable artifact,
changed run/attempt or moving main fails closed. It does not consume an
unprivileged proposal from a caller. The full acquired proof is retained in
a protected per-release file; its digest and CI attempt are part of the
request and therefore the exact approval binding. Reacquire before publishing
the request, and recheck mutable GitHub run/attempt identity at activation
gates. The existing manually protected CI route remains separate.

After a previously accepted release, `server-refresh-capture` (also called
inside automatic preparation) advances the protected capture identity only
from the latest exact terminal accepted journal and the retained stopped
predecessor. Compare original runtime hash, current container identity,
image, revision, mounts, networks and configuration, and revalidate the
existing health, dependency, pilot and capture prerequisites. Persist a
journal-bound immutable successor receipt before atomic configuration
publication. An interrupted refresh may retry the same receipt; unknown or
conflicting evidence and nonterminal journals HOLD. A manually replaced
container is not automatically adopted. No old snapshot is restored, no
container is restarted, and no new approval is generated.

These are preparation/configuration steps, not activation. Production
operator installation, credential availability and scope, and exact-image
PG18 release-specific rehearsal still require separate acceptance. The
automatic preparation path still requires a reviewed independent rehearsal
and protected one-time release approval. Recent epoch recovery is not
enabled by these steps.

### Explicit reconciliation of an incomplete server image preparation (#326)

Docker's traditional store uses the config digest as the image ID; the
containerd store may expose a manifest digest while buildx writes the config
digest to its IID file. The build route verifies the IID against the actual
saved, content-addressed image rather than equating those two values.
Unrelated digests, changed aliases and any invalid layer/config remain HOLD.

The fixed, separately authorized `server-reconcile-prepared` command is
only for exceptional incomplete preparation. It reads the protected
`server-next-ci.json` (current exact successful main push) and
`server-reconcile-image.json` (exact format-1 object with live, old_id,
base_image, image, build_revision, build_ci_run, build_ci_sha256,
current_main, current_ci_run and deploy_authorized=false). It derives the
original staged CI path from the protected build revision/run. It verifies
that CI's original bytes, exact immutable image, both source inventories,
actual saved layer, current live identity and (if main advanced) unchanged
application inputs using the existing reuse contract. It never substitutes
a different image, re-labels, rebuilds or removes one. It records a separate
non-authorizing reconciliation receipt explicitly saying the lost original
build IID was not verified. Identical incomplete output may be resumed;
conflicting output or an existing rehearsal must be reconciled separately.
The original build revision and CI are preserved; the current main/CI are
bound independently. This is not a build receipt or a signed rehearsal.

The same release lock and protected live prerequisites remain mandatory.
No automatic fallback from preparation; no activation, backup/restore,
schema execution, credential creation or approval issuance. A separate
exact-image independent rehearsal and protected one-use activation approval
remain mandatory.

An optional protected rehearsal request field `neutral_editorial_fixture: true`
(default false) enables an additional **synthetic-only** no-op witness. It
requires the previously seeded generated editorial phone, two exact generated
album names, and identical generated published fields before any write. The
target makes an actual draft/publish cycle, the old runtime reads the
generated restricted caption/marker, then the target reopens and redacts
them. The final native export must match the preceding export byte-for-byte.
The rootless binding requires the exact witness and parity evidence only when
explicitly selected; it is not a substitute for the ordinary restored-data
run. No real dossier is a fixture, and no unsigned witness authorizes a
release or certifies operational HOLD behavior.

For a registered prepared image built before a tooling-only main advance,
the independent rehearsal request may specify `original_ci` (absolute
protected original build CI path). In that case `target` and
`ci_attestation` name the current fetched main and its exact successful CI.
The original artifact is verified against its original build tree and CI
digest; complete application/build inputs must be identical to current
main. The execution receipt keeps the original build plan and image label,
while the rootless host binding independently retains current main, current
CI digest and equivalent input digest. Original protected inputs are
revalidated after the isolated worker exits. The default exact-current
image contract is unchanged. No ref repoint, rebuild, relabel or
authorization transfer.

### Reconcile a verified forward recovery (#326, source only)

A successful `server-activate-forward-recovery` leaves the original
`SERVER_FORWARD_HOLD` and the separate `RESUME_VERIFIED` journal intact.
Use fixed `server-describe-forward-reconciliation` to re-attest the exact
running target, retained stopped predecessor, protected inputs, actual
health/auth/proxy/assets/pilot smoke, and both signed restore receipts.
An expired restore point is historical audit evidence only, not a new
activation permit. An explicitly issued short-lived exact-binding approval at
`/etc/velour/server-forward-reconcile-approval.json` is separate from the
capture and resume approvals. Fixed `server-reconcile-forward-recovery`
rechecks both approval and evidence under the existing exclusive lock,
appends the protected receipt, and refreshes the capture identity using the
existing accepted-successor path. No application stop/start, data import,
new deployment approval or automatic client acceptance is performed.
The shared prior-release gates recognize only the exact append-only receipt,
retain all consumed nonces, and use its completion boundary for later recovery
freshness. If interrupted after receipt publication, use the existing fixed
`server-refresh-capture` path to complete the identity refresh; never replay
resume. This does not install a recurring delivery trigger or change host
privileges. Source tests and merge do not constitute live acceptance.

### Single resumable server delivery entry (#326, source only)

`server-deliver-main` is a fixed protected launcher mode with no caller-supplied
revision, image, path, command, credential or approval. It refreshes the
accepted capture identity under the existing lock, verifies the canonical
current-main CI attempt and classifies the actual live-to-main difference.
Source-only changes return `server-delivery-noop` / `NOT_REQUIRED` without
building or switching. UI-only changes return an explicit compatible-UI route;
unknown/build-contract changes and incomplete or superseded staging HOLD.
For a supported server change it stages once using the existing immutable
image builder. A repeated invocation validates the exact published request,
CI attempt, proof and images instead of building again. It reports
`REHEARSAL_REQUIRED` until the existing independent signed compatibility
rehearsal is present and valid; then `APPROVAL_REQUIRED` with the exact
binding until the existing protected one-use approval is valid. It never
issues, renews or replaces those inputs. With both gates satisfied it invokes
the existing protected transaction and refreshes the accepted capture
identity, returning `TECHNICAL_SWITCH_PASS` only after both succeed.
A lost response is reconciled through the existing journal/identity gates,
not a blind retry of a switch. Client acceptance remains separately pending.
This mode does not install a trigger, grant new access or make independent
rehearsal/approval automatic. The fixed route must be separately reviewed,
installed and accepted on the real host before routine use.


### Recovery dependency readiness (#326)

Before decrypting a snapshot, extracting its contents or starting a disposable PostgreSQL cluster, the native restore worker now probes the selected, already reviewed source's installed `pg` with the exact Node binary and clean restore environment. The direct dependency version must agree with package.json, package-lock.json and local package metadata; package and ESM entrypoint resolution must stay inside the selected checkout. The actual module must load and expose Client/Pool. A missing package, version mismatch, import error, unexpected output or 15-second timeout yields `RECOVERY_DEPENDENCY_HOLD` in the private restore log. The worker does not fetch or install dependencies, fall back to another source, decrypt or start PostgreSQL on this failure, or write a new restore receipt. Existing signed receipt replay behavior is unchanged. The check is readiness, not a complete transitive dependency inventory or supply-chain integrity proof; the protected operator remains responsible for reviewed installation and immutable source/dependency provenance. Provision and verify the exact reviewed dependency tree separately before reattempting recovery; no approval or gate is waived.


### Exact source readiness before registering a recovery revision (#326)

As the dedicated non-root recovery account, using an already reviewed and provisioned checkout and the trusted runtime paths, the same worker supports a separate read-only diagnostic:

```sh
python3 -B -E -s -m ops.recover_once check-source \
  --source "$REVIEWED_CHECKOUT" --revision "$EXACT_COMMIT" \
  --root "$RECOVERY_ROOT" --work-root "$RESTORE_WORK_ROOT" \
  --node "$REVIEWED_NODE" --pg-bin "$REVIEWED_PG_BIN"
```

Use the existing protected `--source-map` instead of `--source` to check a registered exact entry, and `--pg-lib` for the reviewed PG library path if needed. No equivalent-source fallback in this diagnostic. Output is a JSON observation binding exact revision, restore-input inventory hash, package/lock hashes, executable hashes and runtime versions to a successful local dependency import. It repeats source and executable identity checks before returning; do not modify sources or binaries during the observation. No archive/key arguments or remote connection, no database, package install, map mutation, signature or restore ACK. `restore_verified:false` and `deploy_authorized:false` are mandatory: this is not durable dependency integrity, runtime isolation or restore proof and cannot authorize a release. On failure it emits a fixed HOLD marker and exits 2. Full restoration independently repeats all existing gates. Do not copy a readiness result to a different revision or host as proof of acceptance.


### Protected recent UI epoch binding (#263 / #326)

The approved source-only recent presentation and compatible UI transaction now requires its trusted local `attest_schema_epoch` adapter to return an exact structured observation, rather than a timestamp alone. Required fields: `format:1`, `live`, `old_id`, `capture_name`, `schema_not_before`, `snapshot_id`, `capture_evidence_sha256`, `schema_plan_sha256`, `storage_identity_sha256`, `epoch_ledger_sha256`. The latter three digests must identify the independently attested current no-op schema report, actual storage identity and durable complete schema/storage change history; arbitrary caller-provided hashes or constant timestamps are not authority. The ordinary signed capture verifier still checks exact live identity, capture evidence and ACK, freshness, and the protected prior-release boundary. The structured observation must match that verified capture, is included in the exact approval and durable recovery proof digest, and must be identical when reattested after quiescence. Both quiesced schema observations must match the epoch's no-op schema digest. Old timestamp-only approved calls fail closed. No scope or freshness expansion, automatic fallback, new capture within a successful fast-path transaction or data restore on rollback. This is a stricter consumer contract only: no installed host CLI, producer of complete durable epoch evidence, or live fast-path acceptance. The conservative installed release route remains authoritative until those gates are independently reviewed and accepted.


### Capture-bound epoch record (#263 / #326)

The existing ordinary capture transaction accepts an optional trusted local `observe_epoch` callback. This is an internal source contract, not a CLI option. The reviewed adapter must independently observe the complete current schema/storage history and no-op schema digest, plus actual storage identity; it must never accept a date or digest from a release request. The transaction calls it twice under the existing exclusive release lock, while the exact application is cleanly stopped, around the native snapshot. Changed or invalid evidence fails capture and resumes the exact old application. After the ordinary signed independent recovery succeeds, a private `capture-epoch.json` binds the observation to the exact original capture name, live revision/container, snapshot ID and native capture evidence hash. It is persisted before the ordinary VERIFIED phase. A partial/failed capture is never eligible. No private schema paths or contents are exported.

Protected recent UI activation additionally requires this original protected canonical record to match the current structured observation and signed recovery evidence, re-reading the same bytes and including their digest in the release approval/journal. Missing, mismatched, noncanonical or unprotected records HOLD. Historic captures remain usable under the existing conservative recovery policy; no retroactive epoch marker is created. The record is protected local evidence, not an independently signed schema-history certificate; the signed ACK covers the existing backup evidence. This slice does not implement a complete host epoch-history observer, install or enable the fast route, change freshness or previous-release boundaries, or authorize deployment. Keep the existing conservative host procedure until those remaining gates are accepted.


### Reviewed host epoch observation (#263 / #326)

The existing root-only capture worker supports an optional `--epoch-anchor` only with its existing exact `--confirm-quiesce` approval. This is not a new release command or a source of approval. The protected canonical JSON anchor is a separately reviewed operational audit baseline with exact fields `format:1, live, old_id, runtime_sha256, schema_plan_sha256, storage_identity_sha256, release_inventory_sha256, coverage_sha256`. All identity/digest fields except the 40-hex revision are 64-hex. The audit referenced by coverage_sha256 must cover external PostgreSQL/relay/storage mutations, actual history and the fencing of all other mutation paths; neither a hash alone nor this source code establishes that coverage. There is deliberately no command to generate or auto-refresh that baseline. Do not copy an old anchor to a changed host/revision or manufacture a new one to bypass HOLD.

Early protected anchor and exact capture identity validation occurs before stopping the application. Under the existing capture lock and quiescence the observer reads the actual existing isolated no-op migration-plan probe (including migration state digest), runtime fingerprint, canonical mount device/inode/type identities and the protected terminal release inventory, reusing existing journal reconciliation. The protected anchor must match those observations. Re-read anchor, mount identities and inventory before returning; capture orchestration then repeats the entire observation after the native snapshot. Conservative epoch time is derived from anchor publication mtime and latest terminal journal boundary, never supplied in JSON. Unknown/incomplete journals, unsupported mounts, pending migrations, unprotected anchor or changed inputs fail closed and use the original capture resume path. The observation exposes only digests/timestamp, not private paths/configuration. Normal capture without this option is unchanged. Current source-only slice wires capture, not recent-release host activation. Same-path replacement of external infrastructure not represented by mount identity or release inventory requires the independently reviewed coverage proof; do not claim complete automatic epoch history. No live use or installation authorized.


### Protected host integration for recent UI releases (#263 / #326)

The existing compatible host request supports a mutually exclusive optional `recent` object with exactly `anchor` (absolute protected reviewed anchor path) and `capture_name` (exact original ordinary capture directory name). The existing fixed operator describe/activate modes now select the protected recent compatible UI policy for such a request. No new executable, arbitrary command, permission or approval format. Only protected approval description or activation is accepted; no legacy confirm-target, automatic fallback, reviewed legacy UI combination or image build through this mode. The same source/image/CI/backend eligibility remains mandatory. Description takes the existing lock, verifies the original signed recovery and current protected host inputs, and returns the ordinary exact approval binding without creating a release journal/candidate, stopping the application or consuming approval. It does not claim a fresh database observation: while running, the schema digest is taken from the reviewed anchor and original capture record. Activation independently repeats the preflight, then uses the existing paired actual no-op schema probes on the stopped old and candidate images. The host observer revalidates the original anchor, capture record, mount identity and protected release inventory while stopped. Only the exact transaction-created current journal (name and exact canonical bytes in its designated phase, derived inside the lock, not a request field) is excluded from that inventory; all other incomplete journals HOLD. A new accepted/rolled-back release changes the previous-release boundary, so successive reuse of the same capture is not authorized by this slice. No relaxation of age, path or mutation constraints. Coverage audit and external mutation fencing remain separate prerequisites. Source-only integration; no installation or real-host fast-path acceptance. The ordinary conservative route is unchanged without recent configuration.


### Rollback restart fencing (#263 / #326)

The existing compatible host rollback now verifies the exact old and candidate runtime configuration before mutation, disables the candidate restart policy before issuing stop and reads back the disabled policy. It verifies the candidate is stopped and not restarting, its exact identity/name and disabled restart policy after rename and again immediately before restoring the old container. Unknown competing runtime, ineffective or lost restart update, altered configuration or policy and uncertain state fail closed under the existing durable ROLLBACK_INTENT reconciliation boundary. Old name/configuration and restored restart policy are checked before resume. No container deletion, data import or weakening of forward-only mutation HOLD. These are source checks with synthetic Docker command tests, not actual installed host rollback or proof of atomic exclusion against an external privileged Docker writer; the reviewed operational fencing requirement remains.


### Encrypted queue admission (#263 / #326)

The existing immutable encrypted export directory is the pull queue; there is no second spool or new transport. The internal `queue_quiesced_capture` publishes an already sealed capture using its original trusted timestamp and existing atomic publication, then verifies the original ciphertext and published manifest/evidence/archive. It returns stable exact-identity evidence with `delivery:"queued"`, `independent_restore_verified:false`, and `deploy_authorized:false`. The read-only `verify_queued_capture` repeats those checks without publishing, repairing, fetching or waiting for an ACK. Freshness is bounded to at most one hour, default 900 seconds, measured from capture. The signed ACK verifier shares the same protected export byte verifier and still requires the actual independent signature and restore evidence. Queue admission proves neither remote transfer nor successful decryption or native restore, and does not attest the fresh native snapshot; the future compatible server transaction must separately verify its native capture, old/new format compatibility, writer quiescence, a recent signed independent restore point and safe rollback. No release route, activation permission, automatic queue processing or retention change is introduced. Existing recovery polling and conservative release remain unchanged.


### Local native capture and encrypted queue evidence (#263 / #326)

The shared `restore_snapshot.verify_local_native` validates the protected native bundle and relay SQLite file against exact capture evidence. It requires the expected two-entry layout, bounded size/count, owner-only permissions, regular single-link files, no unexpected sidecars, and stable filesystem inventory around tree/manifest and relay logical integrity checks. The existing failed-target capture uses the same verifier. The separate internal `local_capture_and_queue` verifies native evidence before immutable encrypted publication and repeats local and queue evidence checks before returning; `verify_local_capture_queue` rechecks without republishing. Both bind to the original capture time, revision/container and sealed evidence digest. A failed post-publication check leaves the immutable encrypted object intact but supplies no successful composite receipt. No new transport, approval or live release path. This verifies local bytes and manifest totals against trusted evidence, not actual importability or ciphertext-to-native equivalence (the latter relies on the existing reviewed encryption helper); independent signed restore evidence remains a separate required gate. Existing writers must remain fenced under the release lock. No claim of atomic exclusion against a privileged external writer.


### Reversible queued compatible server transaction (#263 / #326)

The internal `locked_server_queued_noop_release` reuses the existing serialized server release transaction. Its distinct protected approval policy is `server-queued-compatible-noop-v1`; approval binds the exact reversible server rehearsal evidence, approved zero-migration plan and prior signed recovery/epoch proof. The reviewed adapter must verify the exact reversible (including old-runtime post-write) rehearsal, not forward-only evidence. The prior ordinary capture must be for the current live revision/container, after the protected epoch and previous-release boundary, with matching protected epoch record and independently signed recovery ACK. It is checked before candidate creation and again while stopped; only the exact internally created queued-server journal may be excluded from inventory in its designated phase. The no-op schema plan must match the epoch and both actual stopped observations. Under the existing release lock, capture fresh native data, encrypt and verify local bytes/queue, persist the exact private queue receipt and digest, take a second quiesced native snapshot and verify its actual bytes and equality to the first, recheck source/image evidence, prior signed recovery, queue receipt and archive, approval, schema and freshness before switch. No fresh ACK wait, no migration dispatch or old data restore on rollback. The result and durable journal distinguish queued delivery from independent recovery: `fresh_independent_restore_verified:false`. Failed proof leaves existing evidence intact and follows the original rollback/HOLD path, never a fallback to another policy. The prior signed recovery, trusted capture/encryption, reviewed external mutation fencing and reversible exact-image compatibility remain mandatory. Internal source API only: no installed host dispatch/configuration or live authorization is supplied here; the conservative server path is unchanged. Synthetic container/plan/approval adapter, real local CMS and SQLite fixtures and a test-only signed prior ACK are not actual distinct-image switch, independent native restore or live acceptance.


### Protected queued server request (#263 / #326)

The existing protected server request accepts an explicit optional `recent` object containing `anchor`, `capture_name`, and `scope`. The latter contains exact `live`, `target`, `source_tree`, `runtime_delta_sha256` and the classification `compatible-no-schema-storage-identity-auth-topology-change`. It must be an operator-reviewed assessment of the complete exact diff, not a classification generated merely because the schema plan is no-op. The scope must match the immutable candidate artifact; the original independently signed reversible no-op rehearsal (including old-runtime post-write compatibility) must also pass. Forward-only, pending/unknown migration or mismatched scope fail closed. The existing `server-describe` and `server-activate` bootstrap modes use the same locked queued transaction with exact prior recovery/epoch evidence bound to the protected approval. Description exits before approval consumption, journal creation, snapshot or candidate creation. Activation repeats the evidence gates and prints a separate queued/not-independently-restored marker. No new launcher command or permission is introduced. Existing requests without recent configuration retain fresh independent recovery. Request-replacing preparation/delivery/reconciliation routes explicitly reject queued requests in this slice; a separate reviewed request is needed for another target rather than silently carrying forward the scope or falling back. This is source integration only, not a claim that the installed operator supports the new mode, nor an authorization to install or activate it. Exact installed bundle review, external mutation coverage, real reversible compatibility rehearsal, fresh epoch-bound signed recovery and separate owner-approved operational acceptance remain required.


### Resumable queued server delivery (#263 / #326)

The existing fixed `server-deliver-main` entry can reuse an explicitly reviewed queued request only when the protected current CI proof, exact run/attempt, target, artifact and reviewed scope remain identical. A pending queued request cannot be superseded, reclassified as a no-op/UI release, silently downgraded or rebuilt under a different policy. The staged result binds the queued request digest; the description and exact approval must preserve the same policy and configuration. No new launcher command or authority. After a successful queued switch, the existing capture-successor receipt, exact accepted journal and protected local queue receipt must match the current capture identity and immutable artifact before preparation of another changed server target. Only then is the previous `recent` scope omitted from the new request. The new target defaults to conservative independent recovery unless separately reviewed for acceleration; no automatic classification, approval or scope inheritance. Failed, unaccepted or ambiguous transitions hold, preserving existing artifacts and receipts. Other request-replacing preparation and reconciliation entry points still reject queued configuration. This source path requires separate installed bundle, external epoch coverage and real reversible rehearsal acceptance; it does not authorize or demonstrate production activation.
