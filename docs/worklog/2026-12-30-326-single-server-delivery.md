# #326 — fixed, resumable server delivery entry

Base: 2d0ce80d0af4a94517c550dee011935dc1ce5184; owner #326.
Before: verified forward resume reconciled and capture identity current; server
preparation, exact approval description and activation exist, but no single
resumable current-main entry. Scope: fixed server-deliver-main route uses
existing protected CI acquisition, source classification, immutable staging,
signed rehearsal, exact approval and release transaction, then refreshes capture
identity. A source-only main is a no-switch result; unsupported routes and
partial/stale stage evidence HOLD rather than guessing or rebuilding. Existing
prepared request is reused only with exact current proof, immutable artifact
and live base. No new approval issuer, signature, arbitrary command/target,
permission, public CI production access or unattended trigger. UI-specific
and independent rehearsal handoff remain separate scopes. Tests: real neutral
Git/lock/staged metadata fixtures, exact gates, retries, source-only/no-op,
missing and stale inputs, fixed dispatch, successful technical receipt and
interrupted refresh. No production mutation from CI.

Validation: exact archived base, 204/204 focused Python tests PASS (CI host 4, operator 17, server host 43, forward recovery 21, compatible release 44, approval 11, failed target capture 7, schema probe 8, server release 15, offsite 32, candidate 2). New tests exercise real neutral lock/staged metadata with mocked CI/host/image/rehearsal/activation boundaries; the existing suites also exercise real Git and signature fixtures. The existing activation callback rejects a changed delivery binding before reading its approval. No real deploy, privileged install, rehearsal transport, trigger or credential provisioning. The live container was observed healthy with zero restarts; protected Actions credential availability is not established by the unprivileged observation.
