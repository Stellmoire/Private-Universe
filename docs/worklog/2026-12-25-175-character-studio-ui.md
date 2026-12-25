# Studio UI — #175
Date: 2026-12-25
Baseline: 15c1545c6c55cc7f501f7b372bb68c8d583b3e0d
Branch: feat/175-character-studio-ui
Depends #170/#172/#174.

Before implementation: extend existing dossier with private editor, no separate app or public access. Scope: full v1 fields, version history, explicit import, scoped capability, accessibility and responsive browser tests. No providers, paid requests, memory collection, migrations or deployment in this slice. Acceptance: owner/coauthor capability, no reader control, save/approve/preview, conflict preservation, mobile/desktop bounds, no browser persistence. Risks: suspension intentionally discards unsaved edits; server read/write state remains authoritative. Local checkout not established; exact-head hosted CI required. No live acceptance.

2026-12-25 sync with #159 via Studio API 2c71c17147f5a7151ff4115840a21a6e66aad41e. Replayed package script and disposable PG capability assertions on updated parent; browser files unchanged. Exact-head combined CI required.

2026-12-25: sync with #16 and current Studio API 2c078cb6e63d1258cccae7382e7a7cca9883392b. Replayed package script and disposable PG capability tests; previous CI 51805645372 passed, new exact-head CI required.
