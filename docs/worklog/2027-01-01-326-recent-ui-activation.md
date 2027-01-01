# #326 — Resume reviewed recent UI activation through delivery

Baseline: `ffc2d993c47bfd63137cd5e773a9199c49476d37`; owner #326, recovery #263.

## Before implementation

Reuse the existing protected recent UI transaction from compatible_host. Extract its existing describe/activate logic into a shared function, preserving paired no-op schema, signed recovery/epoch, journal and exact approval checks. The fixed delivery entry may invoke it only for an explicitly reviewed recent UI configuration and exact short-lived compatible approval; otherwise return a non-authorizing waiting status. Bind staged config and artifact, never fall back to fresh or legacy policy, never issue or renew approval. Refresh capture identity after successful activation; distinguish client acceptance pending. No new services, provider addresses, schema changes or production installation. Add targeted tests for missing policy/approval, drift, successful mocked switch and failure. Source/fixture evidence only; separate installed-host acceptance remains required. Independent Velvet quality catalogs do not attest this repository; use source and targeted tests.

## Implementation and evidence

Shared `recent_ui_release` between the existing compatible CLI and server delivery. Staging binds the exact compatible request digest; delivery verifies the protected recent policy, exact binding, and existing approval before invoking the same locked transaction. Missing/expired approval returns waiting; recovery or policy drift remains HOLD. No fallback or automatic approval creation. Refresh the accepted capture identity after technical success; client acceptance stays pending. Fixed compatible request/approval paths, no provider-specific data.

Isolated RDC checkout `f33200774c55dc0bf5a4343066d8549847790729`: Python unittest server 55/55 PASS; compatible 48/48 PASS, total 103. New mocked routing tests cover missing/expired approval, exact context drift, recovery HOLD, successful technical switch and identity refresh. These are unit/source tests, not actual production switch acceptance. No live changes. Remaining: automatic eligible epoch-bound capture selection and enrollment, queued-server-to-UI retirement, transfer/rehearsal automation, measured timer activation and real end-to-end acceptance. Hosted CI pending.
