# Private AI HTTP pilot — #199
Date: 2026-12-25
Baseline: 0b247dbb74c69e93f94e33371c34ef04b5d2f8c8
Branch: feat/199-private-ai-api
Independent from pending #196/#198.
Before implementation: wire existing dialogue/memory/character storage to exact owner-only private API with injected runtime, explicit per-send consent, server-owned scope/version/model and input/output gates. List/create/read/send/delete and memory operations, synthetic full HTTP+PG+gateway coverage. No schema changes, credentials, concrete provider, production wiring or paid calls. Acceptance: default off, role/CSRF/forged target denial, duplicate replay, metering fixture, retrieval and deletion. Decision: first pilot only personal owned characters of canonical owner; canon and lore remain excluded. Current-session checks are not atomic with transport; production durable ledger and actual policy are prerequisites. Exact-head CI required, no live acceptance.

2026-12-25: Lore Storage merged at aae5929185f4c3db28ff839a07baca5320052f92. Replayed pilot fixture and package check without replacing lore migration or backup tests. Repeat exact-head CI.
