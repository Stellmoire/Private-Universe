# #278 — shared AI target resolution

Date: 2026-12-27
Base: 373d37de38e491d86ba41c1c90710b2b4f45a6c6 (stacked on PR #294)
Branch: feat/278-ai-target-access
Owner: #278, related #283/#282/#288/#294

## Before implementation

Current main 255ee092; #282 and #288 have successful prior exact-head CI, #294 in progress; all open, no merge. Main advanced and mergeability must be revisited. Read current Private Universe AGENTS.md, owner issue, previous policy worklog, current character store/core, dialogue engine, private pilot API and exact policy branch repository/transaction. This dependent slice composes with the policy rather than duplicating it.

Add canonical repository server-only request-bound target reader. Scope derived from trusted authenticated principal, not client JSON; guard rechecked inside each transaction. Resolve policy and exact current approved version in one repeatable-read snapshot. Explicit enabled canonical grant is operator publication for that specific recipient/version/digest, not a global archive permission. Personal targets must belong to caller, have device_kind character and not be a canon guest. No historical, unknown or minor target; no private definition returned to catalog. Catalog enumerates only granted eligible targets with safe name and price, no draft, lore or other workspace identity. Resolve exact target for future engine, verify current policy revision and digest; own identity immutable. No provider, wallet, API or live access expansion. Next composition must recheck grant/consent immediately before dispatch, serialize admission with policy updates, preserve own session read/delete after revocation, and keep Kael legacy route unchanged. This reader alone is not a complete dispatch authorization or a persistent publication UI. Test synthetic ACL, revoked/changed target, invalid scope, isolated reader and PG integration. No production mutation or merge.

## Implementation and verification checkpoint

- Added `postgres-ai-target-access.mjs`, exposed as internal canonical repository `aiTargetAccess({userId,guard})`. Derive workspace from verified principal using the established hash namespace, require registered workspace, check trusted guard before/during/after read, resolve entitlement plus current approved character in one repeatable-read transaction. Explicit recipient-specific enabled canonical grant is required, own personal character must not be a guest/self. Current approved version, normalized definition digest and adult status must match. Catalog returns only authorized safe display metadata and quoted tariff; internal resolver supplies scoped snapshot and entitlement. No HTTP, Studio write, gateway, provider or payment route connected yet. Final dispatch must still enforce durable admission/consent and race-safe policy revalidation; snapshot read is not atomic with external provider calls.
- Added three focused tests covering two principals, canonical versus own personal targets, no foreign grant, non-disclosure of definition/limits/workspace key, exact selection, revoked grant, stale approval, changed digest/adult status, malformed client inputs, missing policy and guard failure. Exact five GitHub blobs at f16e7b3d007a8a16f9f4ab3b4ca665aea258b308 matched git hash-object; Node 24.22.3 syntax and **3/3 tests PASS** in isolated directory. Added disposable real PostgreSQL integration test for two provisioned users, exact shared and own approvals, update invalidation, revoke and continued native backup/restore. Hosted CI pending.
- Stacked source-only PR targeting #294's branch, not main; must be integrated after policy storage and revalidated against latest main. #282/#288 are independent foundations, prior CI green but no merge approval. No actual user grant, publication, credential/wallet access, inference, production mutation or deploy. Existing owner Kael untouched. Previous unrelated blocked sudo not repeated.

## 2026-12-27 — stacked parent synchronization

Integrated prepared immediate parent PR #294 (exact 7b1b423d72e3199bc4335eb242c044d476843f69) including current main. Preserved bounded stack and source-only default-off behavior. Local Node 22 static/public-boundary, PostgreSQL fixture syntax, focused tests and staged diff checks PASS. Hosted full exact-head CI and retarget/revalidation after parent integration remain required. No main merge, deployment, runtime enablement, actual grant or billing change.

## 2026-12-28 — stacked parent reconciliation

Integrated exact parent #294 ac7f1d86cedfa5a408081f200a1b70490b737bc4 into exact feature bf108cc533db7ee6a7cd1fe2ffa46f6aad9be11c. Only package.json conflicted; preserved all static checks additively. PostgreSQL repository and fixture merged cleanly, retaining policy/wallpaper independent migration coverage. Static, public-boundary, staged diff, PostgreSQL fixture syntax and 38/38 focused tests PASS. Full hosted PostgreSQL and exact-head CI remain required. Source-only synchronization, no merge into main, runtime, wallet or permission changes.

### 2026-12-28 — parent synchronization
Merged exact policy parent 6adc9f8, preserving the ordered migration journal, shared accounting and target authorization. Source-only; no runtime activation or permission changes.

### 2026-12-28 — exact main acceptance
PR retargeted to main at e0abeaab21ffe318fc78218e9a2deabab022623a. Previous run 52318556102 was dispatched before retargeting: its synthetic merge c8dac9bd7fa6f6779073481f527a425a87840d82 used the former policy branch as parent, although its tree equals the retargeted merge tree. Do not treat it as exact-main acceptance. Trigger a fresh run on the new base. No source or activation changes.
