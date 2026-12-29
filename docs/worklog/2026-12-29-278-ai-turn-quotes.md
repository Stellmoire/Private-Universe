# #278 / #283 — shared AI turn quote boundary

Date: 2026-12-29
Base: 81f7dd6b0d2448dd817e114d7250f066ebb62c97
Branch: feat/278-ai-turn-quotes
Owner: #278, related #283

## Before implementation

Verified #282/#288/#294/#297/#300/#301 all merged; current main 81f7dd6 has successful push CI 52502505948 and 52502505862. Read Private Universe AGENTS.md, owner issue, existing quote contract, target access, session, dialogue storage/engine, shared budget and transaction composition. Reviewed Velvet routing; no changes to Velvet proper. No duplicate open PR for this slice.

Connect signed VL pricing to authenticated, durable chat state and exact current target/policy. Accept canonical null or own personal workspace only. Issue a server-only offer against a fresh unattempted turn; verify against the exact pending attempt (revision + 1 and text hash), current target approval and policy, explicit request-specific consent bound to the offer, and server-derived provider ledger request identity. Do not send the signed internal envelope or scope identity to browser; public presentation and opaque quote transport remain later API work. Expose a transaction-bound verification helper for future serialized admission. No provider dispatch, reservation, wallet mutation, real consent or authorization changes. Verification is not consumption or durable exactly-once billing; final admission and pre-dispatch guards, wallet reconciliation and runtime remain pending. Test canonical/personal, wrong actor/session/target/payload, stale revision, revocation, altered consent, replay and pending mismatch. Source-only, no production deployment.
