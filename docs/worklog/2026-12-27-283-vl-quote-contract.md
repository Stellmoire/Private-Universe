# #283 — versioned VL admission/quote contract

Date: 2026-12-27
Base: 2ee69494569e727d337ca9c3b26cd4f6e04b0b4e
Branch: feat/283-vl-quote-contract
Parent: #278
Owner issue: #283

## Before implementation

The owner clarified that multi-user Velour AI should eventually be paid with вельветы (VL). The current owner-only supervised Kael pilot must remain unchanged. Current #282 is open and exact-head CI was successful, but main has since advanced. This independent source slice does not depend on merging it.

Read current Private Universe AGENTS.md, #283, current private AI API/runtime, model gateway and budget schema, package scripts, open PR list. Also reviewed Velvet AGENTS/tool routing for cross-project boundaries. No changes in Velvet proper or its wallet, no direct integration with real account/payment data.

Implement a small server-only, pure quote contract: explicit trusted grant (free or paid), authenticated scope and exact approved character/target version, requested profile/session/revision/request identity and payload digest; positive integer VL for paid tariff, zero for explicitly free grant; immutable tariff revision; bounded validity and signed canonical quote. Verify current authority, exact binding, current tariff/grant revision and expiry before admission. Fail closed on unknown mode, incorrect signature, changed text or target, revoked grant or price change. No automatic fallback to free. No wallet mutation, external calls, actual charges, schema, live API or UI changes. An accepted quote is not a reservation or payment authorization. One-use durable operation identity and dual-ledger reconciliation remain later #283 steps. No approved price or exchange-rate assumption.

Tests use synthetic keys, grants and data only; test invalid amounts, scope/target/revision changes, tampering, expiry, revoked access, free vs paid and exact request binding. Run isolated Node tests and static checks, then hosted exact-head CI. No merge/deploy in this slice.
