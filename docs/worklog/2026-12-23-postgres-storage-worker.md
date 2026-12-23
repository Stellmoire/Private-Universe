# PostgreSQL migration — Telegram storage worker (#102)

Baseline 24217f017b7779cf8f9732fe792df012229770bb, stacked on #110.
Scope: native canonical-only outbox and receipt journal, identity validation,
persisted reservation before transport, no blind resend, verified readback and
bounded interactive cache. Reuse shared storage verification algorithms.
Acceptance: synthetic PostgreSQL 18.7 and in-memory transport, ambiguous send
and topic, restart/readback retry, duplicate prevention, identity mismatch,
scope isolation and no physical deletion. Preserve existing SQLite behavior.
No real Telegram send, no relay changes, production selection or Diamond access.

## Evidence
- Canonical-only PostgreSQL worker binds existing storage identity and preserves
  receipt/topic state. Reservations commit before network calls; uncertain and
  pending records never automatically resend. Received records retry verified
  readback only. No deletion of local originals or changes to independent relay.
- Shared verification and cache support asynchronous journals while retaining
  existing synchronous SQLite tests. 25/25 focused regression tests passed.
- PostgreSQL 18.7 disposable integration 8/8 PASS: persisted reservations visible
  across connections, concurrent worker duplicate protection, imported uncertain
  receipts, topic/send failure, readback retry, verified cache, personal isolation,
  identity mismatch and local bytes retained. Transport was synthetic, not Telegram.
- Remaining: real relay acceptance after authorized cutover, physical media
  reconciliation, native backup/restore and complete runtime acceptance.
