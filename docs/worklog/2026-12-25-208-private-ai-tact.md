# Private AI Tact — #208
Date: 2026-12-25
Baseline: a45de786383beb2f99f2a0817036f3c8ee4e66e3
Branch: feat/208-private-ai-tact
Depends #199/#200, #203/#204, #197/#198 (merged).
Before implementation: owner-only capability gated My Space self-phone Tact subview, isolated session list/create/read/delete, explicit per-send consent, no automatic resend, pending state, memory consent and exact quote confirmation with revision, abort and private DOM cleanup on lifecycle. Existing UI and API contracts reused. Neutral mobile/desktop browser fixture; no real API, secrets, production deployment or schema mutation. Decisions: modal uses existing Studio styles, manual and AI history remain separate, unsent input discarded on close, explicit read refresh after uncertainty. Provider-specific disclosure and live behavior still require acceptance. Exact-head hosted CI required.

2026-12-25: initial CI 51823369873 failed browser test (48/49 passed), timeout finding exact character select label; root cause not yet proven. Explicit accessible labels, exact regex for nested fixture routes, bounded diagnostic on picker timeout, stale-close guard. Replayed bounded UI changes on #205 dossier/unlock main 2e71f5bc49fd4fe60d95be1b522c0ed1550fc273; no production change. New exact-head CI required.

2026-12-25: fixed UI CI 51826233257 passed. Sync with merged OpenRouter 922e1f4574a9e5ab3c434b2b3e17def7ff8edd3b; preserve adapter syntax check and AI browser test. Exact-head CI required.

2026-12-25: replayed exact nonoverlapping UI patch hunks over dossier design release and merged runtime 51e9e0aee3aef1e00c524c8ee75e1529f3f17e5a. Prior exact-head CI 51826755009 passed. Preserve current package syntax checks and run combined CI.

2026-12-25: exact-head CI passed before main advanced. Replayed bounded diff over dossier reading release 3261ee597f286ce3c4375e292f124dfac7140d2d; preserve existing dossier changes. Repeat exact-head CI required.
