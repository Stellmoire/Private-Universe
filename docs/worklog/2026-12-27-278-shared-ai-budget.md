# #278 — shared AI budget foundation

Date: 2026-12-27
Base: 773781719a6f60453e2f92f7f62d6fe181d3ed7e
Branch: feat/278-shared-ai-budget
Canonical issue: #278

## Before implementation

The currently live #222 Kael pilot uses one owner scope and exact approved version, with the #264 supervised WaveSpeed invoice protocol. The dedicated key invoice is key-wide, not workspace-wide. New users cannot each instantiate an independent billing baseline for the same key. Owner requests multi-user Tact/characters and Studio administration; this first source slice addresses the shared durable financial boundary, not a live permission expansion.

Read Private Universe AGENTS.md, current exact source for model gateway, supervised adapter, startup, private AI runtime/API, PG repository/transaction and AI budget schema. Related Velvet AGENTS/tool routing read; Velvet Archive-specific quality/worklog machinery does not govern this independent repo. #278 owns the full expansion and bounded delivery sequence. Preserve Kael, current schema and data. No production config/credential writes, no external inference or cost, no merge/deploy. No actual story data or account IDs in source.

Implement a shared-budget repository over the existing per-workspace tables, with a database-wide transaction lock for all normal budget mutations. Aggregate all registered personal journals, not just currently enabled users. Global cap, per-workspace cap and unresolved reservation check must be atomic; use read-committed write transactions and stable registry. Use existing scoped settlement/cache logic with no automatic retries or new ledger format. Separate global status used by supervised invoice verification from scoped user budget. Refuse unknown/invalid histories rather than silently excluding them. Old mode remains behaviorally compatible; later shared runtime rollout must exclude mixed old/new paid writers. Tests include concurrent independent transactions, retained spent/revoked scope, uncertainty, idempotency, invalid scope and no cross-user settlement. No claim that this alone implements the new UI/runtime or permits shared credentials.
