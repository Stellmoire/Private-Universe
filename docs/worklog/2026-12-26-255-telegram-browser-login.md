# #255: browser access using Telegram OpenID Connect
Date: 2026-12-26
Baseline: 22a99b313a7cb2a2ccc7c2a5d58ce0b00721d699 (main)
Branch: feat/255-telegram-browser-login

Before implementation: add an opt-in browser login to the existing HTTPS origin. Preserve Telegram Mini App signed initData, canonical sessions, role policy, phone grants and personal workspace identity. Use the existing bot's OIDC registration, code + S256 PKCE, a bounded one-use flow tied to an HttpOnly Lax cookie, server-side token exchange and RS256 signature/issuer/audience/time/nonce/Telegram numeric ID verification using jose. Keep existing session cookies Strict; do not request phone number or bot write access. Feature disabled by default; no real credentials, identities, production data or live network in tests.

Read Private Universe AGENTS, Velvet AGENTS/tool routing, current main auth/app/startup/client and existing tests, Telegram official Login docs and discovery metadata. Owner issue #255. No production config, access grants, polling/menu, schema, merge or deployment changes. Operator must register exact HTTPS URLs and provide a separate OIDC client secret privately; proxy must redact callback query strings. Focused security/ACL and browser regressions, full synthetic CI and separate real-client acceptance.

Initial isolated verification (Node 22.22.1, WSL): syntax and diff checks PASS; focused auth/coauthor tests 15/15 PASS; synthetic HTTPS browser redirect/reload/logout 1/1 PASS; full unit suite 279 passed, 2 skipped, 0 failed; npm audit 0 vulnerabilities. This is synthetic evidence, not Telegram live acceptance. Main advanced to e476933e5386607656483d1061f3bd9e1f065799 (dossier psychology and AI response alias); synchronize the isolated feature branch and rerun checks before review.

Main synchronization: rebased onto e476933e5386607656483d1061f3bd9e1f065799. The only conflict was an adjacent append to public/style.css; both the upstream dossier psychology rules and browser sign-in rules were retained. No upstream change was discarded. Rerun focused server/browser and public-boundary checks on the rebased candidate before merge.
