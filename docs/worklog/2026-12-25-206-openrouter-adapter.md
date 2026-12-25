# OpenRouter adapter — #206
Date: 2026-12-25
Baseline: c8939ae4076f08089c4edecdc33279cce3e30488
Branch: feat/206-openrouter-adapter
Depends #180/#181, #199/#200, #203/#204 (merged).
Before implementation: opt-in real transport factory, fixed HTTPS endpoint and explicit reviewed routing, bounded SSE with terminal usage and stop/DONE, no retries, provider-reported cost mode in gateway, conservative uncertainty on missing/over-ceiling usage. Review official streaming, routing, usage accounting and error documentation. Acceptance: synthetic fetch tests, fragmented UTF-8, strict routing, metering and failure states; exact-head hosted CI. Decisions: OpenRouter as first transport, USD micro-units of reported cost, strict model/provider match, reject truncation/filter and unsupported frames. No actual model choice, API credentials, network calls to provider, paid traffic, production runtime or deploy. Remaining gates: endpoint privacy/account settings, approved model and tokenizer, full-price bounds, invoice reconciliation and live policy approval. No local full checkout or live acceptance.

2026-12-25: sync with merged Character Lab a45de786383beb2f99f2a0817036f3c8ee4e66e3. No overlapping files. Prior exact-head CI 51822478260 passed; rerun combined CI.

2026-12-25: sync with #205 dossier evidence and native unlock changes at 2e71f5bc49fd4fe60d95be1b522c0ed1550fc273. No overlapping files. Prior exact-head CI 51823438149 passed; repeat CI.
