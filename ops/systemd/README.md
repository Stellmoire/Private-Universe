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

The existing entry returns an explicit compatible-ui route for UI-only
changes; it does not yet prepare or activate that route automatically.
Server candidates still require independent review and exact approval.
No unattended approval or fast-path readiness is claimed here.
The interval is provisional: the current verifier may repeat expensive
provenance reads. Measure API budget and optimize unchanged-main polling
before enabling.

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
