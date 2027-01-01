# Portable delivery trigger (#326)

These static units are an uninstalled, separately reviewed production-role
template. They invoke the existing protected release operator, not another
deployment engine, installer, approval issuer or independent signer.
They contain no provider-specific settings.

## Provision once per production role

Use an enrolled Linux host with Docker, systemd, the verified root-owned
operator bundle and existing protected configuration under /etc/velour.
Validate the exact operator audit, lock, current container identity, source
mirror, recovery transport, capacity and current independent restore.
Keep credentials and role endpoints in private host inventory, outside Git.
The separate recovery role retains independent signing authority.
No public workflow can install or invoke these units.

After separate owner approval, review local overrides with systemctl cat,
verify the reviewed bytes using systemd-analyze verify and install only these
two root-owned 0644 files into /etc/systemd/system. Run daemon-reload,
start the service once on an accepted healthy revision, confirm the expected
no-op or explicit HOLD. Enable the timer only after bounded API/disk/latency
measurement and acceptance. Do not enable with unresolved journals or
ambiguous approval or on an unenrolled replacement host.

## Routine delivery

The timer invokes only server-deliver-main two minutes after completion.
systemd serializes the same service; the existing lock and durable consumed
nonces remain authoritative. A later poll is not permission to replay a
failed approval. An unresolved journal blocks delivery. No service restart
or startup deadline kills an ordinary transaction. Inspect journalctl -u
velour-delivery.service. Disable/stop the timer, not the active service,
when suspending delivery; let the service finish and inspect its receipt.

The entry prepares immutable UI candidates and switches only after exact
approval and the configured recovery policy pass. Server candidates still
require independent rehearsal and exact approval. Unchanged accepted
runtime uses idle/no-op verification; actual application candidates still
receive full current provenance verification.

### Optional status and owner approval (requires separately reviewed install)

The status projection at /run/velour-delivery-status.json contains only
non-secret enumerated state, exact public revision/image/CI identities and,
when required, the digest of the complete protected approval binding. It
is advisory, not authority. Compare its timestamp with actual service
status; an unavailable/stale projection is not a successful release.

The optional root-private owner-ui-approval.json enrollment is disabled
when absent. It must explicitly pin the canonical repository and numeric
owner account after separate review. No new credential scope is needed:
the existing read-only credential must already support the public issue
read. Only a fresh, unedited, exact one-line owner comment on #326 of the
form `VELOUR-APPROVE <target> <approval_binding_sha256>` can materialize
the corresponding short-lived UI approval. The digest must come from the
current protected candidate status, not a GitHub merge or a user-supplied
target guess. An authorized account is not proof of a physical click;
agents must obtain explicit consent for that exact approval. Do not post
approval commands as ordinary status comments. A valid manual protected
approval takes precedence. Server/migration approvals are unchanged.
Once accepted by the host, deleting the comment is not a cancellation
mechanism. The durable nonce and original 45-minute expiry prevent renewal
or replay. No unattended approval or remote arbitrary execution.

### Optional continuity of UI recovery (requires real external audit)

The original recent-ui-anchor.json retains its exact audited live,
schema, storage and journal-prefix identity. A separate root-private
recent-ui-continuity.json enrollment pins that immutable anchor digest,
its coverage audit digest and the audited stable storage scope digest.
The coverage audit must explicitly encompass subsequent compatible UI
switches and every external schema/storage/relay mutation path and
fencing requirement. The normalized scope removes only the application
image reference, exact revision label and reviewed restart/OOM
normalizations; actual mount device/inode and all remaining runtime
configuration remain bound. Never create enrollment merely by copying
hashes, or reissue the coverage audit from an accepted container.

Enroll before acquiring an actual signed epoch capture. The existing
ordinary epoch capture path must attest the original exact anchor and
independent restore. The distinct continuity UI policy can use this same
original capture for several exact approved UI switches inside its
original freshness window (currently 24 hours). Each accepted transition
adds a durable link after post-commit smoke; no fresh native capture or
offsite restore wait occurs inside the UI cutover. The original signed
receipt, immutable audited prefix, all subsequent accepted links,
current runtime/storage identity, paired schema and exact CI/image
approval are revalidated. Rollback, server release, unknown history,
scope drift, missing/expired signed evidence or failed audit is HOLD.
Never fall back automatically to another policy. The original capture's
age is not renewed by a release.

This implementation does not yet provision the initial external audit,
schedule periodic new production captures or renew the continuity
checkpoint after its freshness window. The independent recovery consumer
is not a periodic production capture producer. Those are required
before continuous unattended fast-path operation. The original strict
current-epoch and conservative fresh routes remain available only under
their own policies and approvals.

## Moving providers

Install the same reviewed units only on an accepted production role.
Configure private paths, transport and new identities at enrollment.
Before role transfer, disable the old timer, finish any active transaction,
fence the old writer and validate restored data and ACL on the replacement.
Do not run two active production operators against shared storage.
A replacement recovery role must demonstrate independent restore and its
newly enrolled identity before retirement of the old one.
This template neither migrates data nor changes DNS, SSH permissions,
trust anchors, recovery keys or host enrollment. Retain prior receipts.
