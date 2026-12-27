# #278 — shared AI target resolution

Date: 2026-12-27
Base: 373d37de38e491d86ba41c1c90710b2b4f45a6c6 (stacked on PR #294)
Branch: feat/278-ai-target-access
Owner: #278, related #283/#282/#288/#294

## Before implementation

Current main 255ee092; #282 and #288 have successful prior exact-head CI, #294 in progress; all open, no merge. Main advanced and mergeability must be revisited. Read current Private Universe AGENTS.md, owner issue, previous policy worklog, current character store/core, dialogue engine, private pilot API and exact policy branch repository/transaction. This dependent slice composes with the policy rather than duplicating it.

Add canonical repository server-only request-bound target reader. Scope derived from trusted authenticated principal, not client JSON; guard rechecked inside each transaction. Resolve policy and exact current approved version in one repeatable-read snapshot. Explicit enabled canonical grant is operator publication for that specific recipient/version/digest, not a global archive permission. Personal targets must belong to caller, have device_kind character and not be a canon guest. No historical, unknown or minor target; no private definition returned to catalog. Catalog enumerates only granted eligible targets with safe name and price, no draft, lore or other workspace identity. Resolve exact target for future engine, verify current policy revision and digest; own identity immutable. No provider, wallet, API or live access expansion. Next composition must recheck grant/consent immediately before dispatch, serialize admission with policy updates, preserve own session read/delete after revocation, and keep Kael legacy route unchanged. This reader alone is not a complete dispatch authorization or a persistent publication UI. Test synthetic ACL, revoked/changed target, invalid scope, isolated reader and PG integration. No production mutation or merge.
