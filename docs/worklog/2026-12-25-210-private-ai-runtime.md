# Private AI runtime assembly — #210
Date: 2026-12-25
Baseline: 644f8bebcc03f2599011d4866ab7f6e9018c20a8
Branch: feat/210-private-ai-runtime
Depends #206/#207 and merged #199/#200,#203/#204.
Before implementation: default-off exact configuration, scope-bound OpenRouter profile and durable budget, review fingerprint and trusted injected review/admission/input/output policy and model tokenizer, startup accounting and pre-dispatch review after reserve. No actual provider selection, credentials, paid request, database migration, production wiring or deployment. Acceptance: synthetic default-off/invalid configuration, scope mismatch, review revoked, unresolved hold, metered transport, post-reserve denial releasing hold. Decision: one reviewed profile, USD, one concurrent generation, 8192 output bytes; evidence digests are references, not verification. Exact-head hosted CI required. No local full checkout or live acceptance.

2026-12-25: sync with dossier design release b8a7acc0da441c3f674581f3c64cdbc1c63d1a80. No overlapping files. Prior exact-head CI 51826780397 passed; repeat CI required.
