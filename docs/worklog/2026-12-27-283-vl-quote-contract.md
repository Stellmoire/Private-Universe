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

## Implementation and verification

- Added `server/ai-vl-quote.mjs`: strict canonical HMAC-SHA256 signed integer VL offers, trusted free/paid grant and enabled tariff required, exact workspace/character/version/definition/model/session/revision/request/payload binding. Bounded validity (default 120s, maximum 300s), exact current grant/tariff revisions and price recheck. No credential, story content or real price in source.
- Added seven synthetic tests: quote integrity/roundtrip, explicit free entitlement, exact request and target binding, tamper/wrong signer, revoked or changed authority, expiry, and explicit non-payment/replay boundary.
- Full branch clone delayed at Git transport. Instead obtained the two exact GitHub source/test blobs from commit a83de8c53dfa9e1e963e3cff4b643ff94413f185 into a separate private isolated test directory, verified both with git hash-object (source 7fd8a848d35fa19e1338ec009bb255d1a0f92ad9, tests 4ee3a4919c6d63ed2534ee8e91cf39e5193a6cb1). Node 24.22.3 syntax PASS and **7/7 focused tests PASS**, 0 failures/skips. Full hosted CI still required.
- Stateless contract only; verification does not reserve balance, confer actual permission, or prevent replay. Future trusted persisted grant/tariff repository, durable per-request idempotency, dual-ledger reconciliation, canonical wallet adapter, Studio/Tact endpoints and integration acceptance remain necessary. No actual VL tariff, exchange rate, new access grant or wallet/provider/production change. Existing Kael untouched. Prior refused sudo operation unrelated to this source slice, not repeated.

## 2026-12-27 — source-only main synchronization

Merged current main `db25c60bbf7ec91019fa31f2ce319eacc54ca49c` into the existing feature branch, preserving existing changes. Local Node 22 static, public-boundary and staged diff checks PASS. Clean three-way merge; focused quote tests PASS. Hosted exact-head CI and separate owner merge approval required; no main merge, deploy, paid call or runtime change.

## 2026-12-28 — current main reconciliation

Integrated exact main 2e5d887180d2d23d8e62df5cea10e0299d281200 into exact feature a01d4a891708444e5bc0c1b6c25969d741555eb2. Three-way merge was clean; feature diff remains three expected files, both quote source and tests unchanged. Static checks, public boundary, staged diff and 35/35 focused tests PASS, including quote, legacy accounting, gateway, supervised WaveSpeed, optional AI startup and wallpaper compatibility. No real tariff, wallet calls, paid inference, production change or main merge. Full hosted exact-head CI and separate merge approval remain required.

## 2026-12-28 — renewed source acceptance
Source-only #288 synchronized non-force with exact main 5b4e83ad6504ff8e453bff976c617dbd12a5bee5. Preserve signed quote binding, explicit grants and no actual tariff, wallet or dispatch. Full hosted exact-head CI remains mandatory.
