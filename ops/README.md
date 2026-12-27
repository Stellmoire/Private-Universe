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

This is a read-only plan over the fetched origin/main and exact ancestor
baseline. It deliberately never returns deployment authorization. Only an
explicitly reviewed stylesheet-only diff qualifies for the presentation tier.
Server, unknown, mixed, dependency, security, schema, CI and deploy changes
are high risk until a separately reviewed compatibility policy exists.
Documentation/test-only changes need no runtime switch. Even a low-risk
release needs exact CI, owner approval, immutable artifact, rollback, recent
verified independent recovery and post-switch smoke. High-risk requires
current quiesced native+relay evidence, independent restoration and migration
and rollback rehearsal. Before writes, compare the live quiesced pre- and
post-migration content to the independent proof. Never restore an old image
against an incompatible schema, and never drop populated translations.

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
