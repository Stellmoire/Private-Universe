# #278 — shared AI session lifecycle

Date: 2026-12-27
Base: 534f55e20e57b15fbd57e96e90d4d2f6c748ecb0 (stacked on #297)
Branch: feat/278-ai-session-service
Owner: #278

## Before implementation

Read current main 20273079, Private Universe AGENTS.md, #278, preceding target worklog and exact policy/target/dialogue/memory repositories. #282/#288/#294/#297 exact-head CI green; open, main-targeted branches currently require conflict reconciliation. Source-only dependent slice. No Velvet wallet changes; reviewed Velvet AGENTS/tool routing, independent repository contract governs this code.

Add request-bound server-only session service for authenticated registered personal scope: catalog, create, list, read, delete, no send. Reuse existing dialogue engine and durable storage. Create inside one write transaction with canonical workspace lock before personal lock, matching existing canonical writes (policy and character versions). Resolve selection/current approved adult snapshot in the same transaction, not a pre-lock read snapshot. Guard before/inside/after transaction work; exact input and immutable scope. Read/delete own historical sessions despite grant revocation; delete existing storage tombstone and memory/grant cleanup; never remove accounting. Catalog and list include explicit canonical/personal kind to disambiguate equal phone IDs. Do not expose full character snapshots or other scopes. Existing owner pilot API/storage unchanged. No provider, wallet, HTTP, schema change, actual entitlement or deploy. Remaining shared paid dispatch must coordinate policy/character/admission locks, explicit consent and dual-ledger reconciliation. Tests: synthetic session lifecycle, cross-scope IDOR, revoked access, guard failure, multiple sessions, no paid gateway and PG real fixture. No claims of complete multi-user UI or live acceptance.

## Implementation and verification checkpoint

- Added `postgres-ai-sessions.mjs`: request-bound catalog, multiple independent chat creation, list/read/delete on authenticated registered personal scope. Reuses existing dialogue engine, scoped durable CAS/tombstone and memory/grant deletion. No send method or provider dependency. Existing owner pilot API/storage unaffected.
- Creation uses canonical admission lock then personal workspace lock in the existing repository transaction; resolves exact current policy and character approval inside the transaction. Existing history/read/delete require authentication and ownership, not a current generation grant. Final guard failure rolls back writes. No shared character definition or foreign workspace identifier returned.
- Added three focused session tests and extended disposable PostgreSQL two-user fixture to exercise separate sessions, foreign-ID denial, stale selection, revoked grant, and chat-specific memory deletion. Exact thirteen source/test blobs from 46b68b0fd265ce7ebeea73237ff65713f503b6a6 verified by git hash-object; Node 24.22.3 syntax and **6/6 session + target focused tests PASS**, no skips/failures. Hosted full exact-head CI and real PostgreSQL integration remain necessary.
- No new schema migration for session service itself. Depends on #297 and #294; main-targeted dependencies require compatibility reconciliation before merge. Not connected to HTTP/Tact/Studio or paid dispatch. No real grant, wallet/provider requests, credential access, merge, production change or deploy. Earlier unrelated protected sudo refusal not retried. Next slice: authenticated HTTP composition, then shared paid dispatch with synchronized policy/admission and consent.

## 2026-12-27 — stacked parent synchronization

Integrated prepared immediate parent PR #297 (exact bf108cc533db7ee6a7cd1fe2ffa46f6aad9be11c) including current main. Preserved bounded stack and source-only default-off behavior. Local Node 22 static/public-boundary, PostgreSQL fixture syntax, focused tests and staged diff checks PASS. Hosted full exact-head CI and retarget/revalidation after parent integration remain required. No main merge, deployment, runtime enablement, actual grant or billing change.

## 2026-12-28 — stacked parent reconciliation

Integrated exact parent #297 49899b4bdf87a4b3130e9acd426d292cb7628765 into exact feature 58a7c8fca1d5729423f70cd5398b0409157de805. Only package.json conflicted; preserved all static checks additively. PostgreSQL repository and fixture merged cleanly, retaining policy/wallpaper independent migration coverage and scoped chat lifecycle. Static, public-boundary, staged diff, PostgreSQL fixture syntax and 41/41 focused tests PASS. Full hosted PostgreSQL and exact-head CI remain required. Source-only synchronization, no merge into main, runtime, wallet or permission changes.

### 2026-12-28 — parent synchronization
Merged exact target authorization parent 523198a. Preserved shared accounting serialization and canonical admission before personal locking; source-only, no activation.
