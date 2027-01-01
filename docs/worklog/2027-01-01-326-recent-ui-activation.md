# #326 — Resume reviewed recent UI activation through delivery

Baseline: `ffc2d993c47bfd63137cd5e773a9199c49476d37`; owner #326, recovery #263.

## Before implementation

Reuse the existing protected recent UI transaction from compatible_host. Extract its existing describe/activate logic into a shared function, preserving paired no-op schema, signed recovery/epoch, journal and exact approval checks. The fixed delivery entry may invoke it only for an explicitly reviewed recent UI configuration and exact short-lived compatible approval; otherwise return a non-authorizing waiting status. Bind staged config and artifact, never fall back to fresh or legacy policy, never issue or renew approval. Refresh capture identity after successful activation; distinguish client acceptance pending. No new services, provider addresses, schema changes or production installation. Add targeted tests for missing policy/approval, drift, successful mocked switch and failure. Source/fixture evidence only; separate installed-host acceptance remains required. Independent Velvet quality catalogs do not attest this repository; use source and targeted tests.
