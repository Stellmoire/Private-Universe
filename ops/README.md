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
