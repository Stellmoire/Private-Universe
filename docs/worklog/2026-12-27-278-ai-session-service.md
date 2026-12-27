# #278 — shared AI session lifecycle

Date: 2026-12-27
Base: 534f55e20e57b15fbd57e96e90d4d2f6c748ecb0 (stacked on #297)
Branch: feat/278-ai-session-service
Owner: #278

## Before implementation

Read current main 20273079, Private Universe AGENTS.md, #278, preceding target worklog and exact policy/target/dialogue/memory repositories. #282/#288/#294/#297 exact-head CI green; open, main-targeted branches currently require conflict reconciliation. Source-only dependent slice. No Velvet wallet changes; reviewed Velvet AGENTS/tool routing, independent repository contract governs this code.

Add request-bound server-only session service for authenticated registered personal scope: catalog, create, list, read, delete, no send. Reuse existing dialogue engine and durable storage. Create inside one write transaction with canonical workspace lock before personal lock, matching existing canonical writes (policy and character versions). Resolve selection/current approved adult snapshot in the same transaction, not a pre-lock read snapshot. Guard before/inside/after transaction work; exact input and immutable scope. Read/delete own historical sessions despite grant revocation; delete existing storage tombstone and memory/grant cleanup; never remove accounting. Catalog and list include explicit canonical/personal kind to disambiguate equal phone IDs. Do not expose full character snapshots or other scopes. Existing owner pilot API/storage unchanged. No provider, wallet, HTTP, schema change, actual entitlement or deploy. Remaining shared paid dispatch must coordinate policy/character/admission locks, explicit consent and dual-ledger reconciliation. Tests: synthetic session lifecycle, cross-scope IDOR, revoked access, guard failure, multiple sessions, no paid gateway and PG real fixture. No claims of complete multi-user UI or live acceptance.
