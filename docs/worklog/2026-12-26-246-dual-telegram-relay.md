# Dual Telegram storage identity routing — #246

Baseline: 9f7cb5c5858d5281bea33057cfcd054e9d765217 on 2026-12-26. Repo: Stellmoire/Private-Universe. Owner: #246. Parent: #16. Related: #159, #245.

## Before code

Goal: prepare separate trusted legacy Cloud and new dedicated Local Bot API relay endpoints, with exact-bot/forum isolation and readback routing that never confuses old and new file_ids. Existing canonical and encrypted personal original receipts are bound to the legacy bot; a token swap is unsafe. The operational stage is not wired to the new bot.

Bounded slice: fixed allowlisted relay endpoint selection, read-only legacy + new-write provider adapter, provider-specific negotiated limits and isolated synthetic tests. No PostgreSQL migration, credential provisioning, production activation, bot token change or Telegram call. All client-facing authorization and actual DB routing remain disabled until a separately reviewed migration is available.

Acceptance: unknown relays and chat IDs fail before any upstream call; legacy can fetch only legacy receipts, primary can fetch only its receipts; new sends/topics go only to primary; no sends before BOTH verified identities; proper failure behavior with no Cloud write fallback; exact readback integrity tests. Existing default single relay behavior remains unchanged.

Risks: existing Postgres canonical worker explicitly enforces one media_storage_identity and one topic forum. This preparatory dual adapter MUST NOT be wired to app startup before new versioned dual-provider DB and My Space scoped outbox migration. Production still has 50 remote-only originals whose legacy receipts must never be replaced. The official Bot API Cloud logOut 10-minute lockout and shared main Velvet Bot token disallow single-bot production cutover.

## Evidence

Preparation underway. No production services touched.

## Implemented isolated routing slice

- createRelayTransport accepts only two literal service-selectors, legacy and primary; the legacy default retains the exact deployed URL. No arbitrary request hosts.
- Added createDualStorageBridge({legacy,primary}) requiring two different bot/forum identities, verified before ANY operation, with no generic singleton transport interface to prevent accidental wiring into the old PostgreSQL worker.
- Legacy is read-only through this bridge; uploads and topic creation target only new primary. Reads dispatch by immutable Telegram receipt chat identity to exactly one provider. Wrong/unknown cross-provider receipt, bad topic, wrong result identity or size fails closed without retries. Both size bounds remain separate.
- Added no new schema, config flag, credential, app wiring, network attachment or bot operation; no Local bot user or forum exists yet.
- Synthetic isolated tests: dual-storage-transport.test.mjs 4 PASS; paired legacy storage relay tests: total 7 PASS. Full npm test before additional receipt validation: 226 PASS, 0 FAIL, 2 SKIP. npm run check, npm run check:public, git diff --check PASS.

## Remaining, release-blocking scope

- Existing canonical + personal PostgreSQL receipts/topics still have one bot/forum identity; they MUST gain versioned provider assignments and backwards-compatible native backup/import before this adapter can be used by production.
- No separate user-owned BotFather storage bot and private forum provisioned. Old real bot is shared with main Velvet Bot, currently Cloud; never logOut or migrate it as a Velour-only operation.
- No real >20 MiB Telegram Local Bot API readback, failure/restart/revocation, denied cross-provider reference or full independent dual-provider off-host restore.
- Code merge/green CI is NOT live Local transport acceptance and not permission to change production.

## Final isolated verification (2026-12-26)

- npm ci with pinned dependency lockfile: PASS.
- npm run check: PASS; npm run check:public: PASS.
- npm test after the final receipt/thread/identity validations: **226 PASS, 0 FAIL, 2 SKIP**.
- Native disposable PostgreSQL 18.7 and independent restore (networkless fixture): **27 PASS, 0 FAIL, 1 SKIP**. This only tests the existing schema, NOT a new dual-bot schema.
- npm run test:browser, including responsive Chromium: PASS (final responsive sub-suite 7 PASS).
- Focused relay / two-bot transport suite: 7 PASS / 0 FAIL.
- No production API/logout/network/token modification; new provider is not wired to live app or database. No real Telegram Local send.
- GitHub PR/CI and future dual-provider database migration are separately tracked. No claim of live acceptance.
