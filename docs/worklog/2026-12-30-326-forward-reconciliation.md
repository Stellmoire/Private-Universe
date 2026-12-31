# #326 — reconcile the verified forward resume

Base: dcedbeda7b4c3d59fe39fffdf8be35cf3bc0fb16; owner #326.
Before: fixed resume can succeed, but ordinary journal gates still see the
original immutable SERVER_FORWARD_HOLD. User requests routine delivery without
repeated terminal interventions. Scope: a protected exact-target reconciliation
of RESUME_VERIFIED, an append-only receipt, shared effective journal reading
for all prior-release gates, and existing accepted-successor capture refresh.
Keep original HOLD, activation receipt, prior approvals, and independent
restore evidence intact. Reconciliation must not start/stop containers,
restore data, change permissions, or grant future deployment. Client
acceptance remains independently pending. Historical proof may be read for
audit after expiry; it must never authorize a new activation.
Tests: real private journals, exact receipt/digest/nonce and drift rejection,
interruption/replay, protected fixed dispatch, actual existing release gates,
neutral host fixtures. No production mutations in CI.

Validation: exact archived base, 195/195 focused Python tests PASS (forward recovery 21, server host 38, release operator 16, compatible release 44, approval 11, failed target capture 7, schema probe 8, server release 15, CI host 3, offsite 32). New real lock/journal fixtures cover append-only terminalization, malformed and stale proof distinctions, all three consumed approval nonces at the actual ordinary release gate, exact runtime drift rejection, distinct fixed dispatch and interrupted capture refresh recovery. Host smoke/Docker and signed receipt responses are neutral mocked boundaries in the new integration fixture, not a production attestation; existing offsite tests cover signature verification. No service start/stop, privilege/config change, actual reconciliation or new deployment performed. Existing delivery source comparison has an outstanding runtime change; no automatic release or recurring service accepted by this slice.
