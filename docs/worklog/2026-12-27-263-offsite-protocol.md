# #263 — reusable release gates and encrypted offsite protocol
Baseline: ad089e1b5f927a9cff2ae88e58a03ad71e338f6e.
Owner requests eliminating manual mobile-mediated transfers. Existing host-specific
operators and an uninstalled offsite prototype were reviewed privately. This
bounded source slice supplies reusable fail-closed classification, ciphertext-only
publication/read/pull and signed restore attestation validation. No real paths,
identities, backup data, secrets, SSH grants or production mutations in source/CI.
Actual host installation, exact quiesced restoration and schema/rollback acceptance
remain separate; no claim of automatic production deployment.

## Source implementation and local evidence
- Immutable ciphertext publication, bounded restricted read/ACK protocol, pinned
  SSH host verification, atomic pull and SHA-256, independent signed restore
  receipt with exact evidence binding, freshness and retry-safe acknowledgement.
- Independent restore worker uses explicitly provisioned exact source, Node
  22.22.1, PG18, a new local socket-only cluster, import/export tree equality,
  media byte checks, relay integrity and stopped-cluster proof before receipt.
- Single bounded recovery pass selects a fresh immutable snapshot, fails closed
  on a different source revision, serializes attempts and retries lost ACK
  without re-signing or repeating successful restoration.
- Conservative release planning: stylesheet-only, non-runtime or high; no
  automatic server compatibility assertion or deployment authorization.
- Added 9 synthetic Python tests through the existing npm test entrypoint. Local 9/9 passed,
  including CMS roundtrip, receipt binding, partial/corrupt transfer, unsafe
  paths, stale source and lost acknowledgement. The worker orchestration test
  mocks the restore boundary; complete worker/SSH live acceptance is still open.
- No actual production access changes, secrets, timers, storage deletion,
  deployment or paid calls in this slice. Host installation and governed
  release switch integration remain open under #263.
- The separate workflow edit was rejected by the existing OAuth scope; the workflow is unchanged. The ordinary Node test harness invokes the synthetic suite without new permissions.

## Follow-up verification
- Initial exact PR head 687b4e8: GitHub CI run 52076395758 SUCCESS.
- Native synthetic PG source suite: 30 PASS, one expected independent-restore
  phase skip. Full new recovery worker exercised with PostgreSQL 18.7 and
  Node 22.22.1, actual encrypted synthetic native bundle, 291 metadata rows,
  nine media objects (947 bytes), relay digest, exact re-export and signed ACK;
  second invocation reused the receipt. Local in-process transport, not real SSH.
- Added explicit trusted original capture timestamp (no freshness laundering
  by republishing), bounded ACK input, interruption cleanup handlers, and two
  regressions. Local 11/11 PASS. Developer-only full native rehearsal script
  uses the existing synthetic serial source; no private data or host setup.
