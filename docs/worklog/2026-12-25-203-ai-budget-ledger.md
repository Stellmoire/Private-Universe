# Durable AI budget ledger — #203
Date: 2026-12-25
Baseline: 65633707c10a64b3f1711ae2546b7afae00ebd16
Branch: feat/203-ai-budget-ledger
Depends #180/#181 and #199/#200, merged.
Before implementation: scoped PostgreSQL reservations and settlement, single currency, operator lifetime cap, deduplication, one unresolved hold, restart-safe denial, offline verified-evidence reconciliation, native restore validation. No real provider, production migration, wallet, billing UI or paid calls. Acceptance: disposable PG migration, concurrent reserve, exact settlement replay, mismatched currency/scope, uncertain and pending after pool restart, offline reconciliation including overrun; synthetic metered HTTP pilot with durable ledger. Decision: no automatic reset or refund, one unresolved request per scope, 4096 IDs. External invoice and old-backup completeness cannot be proven by this ledger; operational reconciliation prerequisite. Exact-head hosted CI required; no local full checkout or live acceptance.
