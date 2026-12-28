# #278 — shared AI session HTTP boundary

Date: 2026-12-27
Base: f6993a7fa59c3e91383bc17425032778e1345be5 (stacked on #300)
Branch: feat/278-ai-session-http
Owner: #278

## Before implementation

Read current main ad089e1b, Private Universe AGENTS.md, #278, preceding session worklog and exact app, main, auth, private AI routes and test fixtures. #300 full hosted CI 52071435062 SUCCESS. Source-only dependent slice; previous protected operator panel irrelevant, refused sudo not repeated.

Expose catalog/list/create/read/delete via separate exact /api/personal/ai/shared routes, explicit default-off lifecycle mode, PostgreSQL personal Studio only, no coexistence with legacy paid pilot until admission integration is complete. Reuse cookie authentication, origin checks, user admission and current session checks; never derive actor from body. No auto-provisioning via these endpoints. Strict payload size and shape, generic error mapping; no send or wallet endpoints. No role promotion. Test both authorized principals, disabled mode, malformed routes, origin, revoked session, no inference, preservation of legacy route. No actual activation, migration, production mutation or merge.

## Implementation and verification checkpoint

- Added `shared-ai-session-api.mjs` and separate exact shared lifecycle routes for catalog/list/create/read/delete. Request body bounded at 4096 bytes; exact selection and revision fields, no user-supplied actor or pricing, no send/payment/memory mutation endpoint. Existing origin, cookie, current role/session, response recheck and admission are retained. No automatic provisioning via shared routes.
- Added explicit `VELOUR_SHARED_AI_SESSIONS=0|1`, default 0. Enablement requires production PostgreSQL personal Studio and no legacy AI runtime/dependencies. App refuses simultaneous legacy paid pilot and shared lifecycle. Capability indicates lifecycle mode only, not a grant. No actual production settings changed.
- Bound shared service to server-derived session hash and authenticated identity; verify active cookie and registered workspace before scoped transaction, reuse its query interface for in-transaction guard checks to avoid nested pool acquisition. Repeatable-read reads use a consistent snapshot; the HTTP response checks current session again. Creation serializes canonical and personal changes. No claim that this is a complete dispatch-time authorization or distributed transaction.
- Added focused route contract tests and real loopback HTTP tests using synthetic identities and in-memory service fixtures, covering scope, foreign IDs, role preservation, invalid origin/actor/query, revoked reader before response, no implicit provisioning, default-off mode and legacy coexistence rejection. Extended disposable PostgreSQL fixture with one-connection pool, valid bound session, foreign cookie, logout revocation and no nested acquisition. Full real-PG test still pending hosted CI.
- Exact checkout 275cf19159b1148f2133a3a90af84b13ca56ef5c, locked npm dependencies: `npm run check` PASS; **14/14 focused tests PASS**, 0 failures/skips (shared HTTP/API, session/target services, legacy private AI API). Separate private source checkout via Desktop Commander; no production DB, provider call or wallet operation. Earlier unrelated sudo refusal not retried.
- #300 exact-head CI 52071435062 SUCCESS. Stacked on #300; retarget/revalidate after preceding merges. Remaining: real-PG/hosted CI, combined policy/budget/quote branches, shared dispatch, per-turn consent, durable VL reconciliation and Studio/Tact. No merge, live access expansion or deploy authorized in this slice.

## 2026-12-27 — stacked parent synchronization

Integrated prepared immediate parent PR #300 (exact 58a7c8fca1d5729423f70cd5398b0409157de805) including current main. Preserved bounded stack and source-only default-off behavior. Local Node 22 static/public-boundary, PostgreSQL fixture syntax, focused tests and staged diff checks PASS. Hosted full exact-head CI and retarget/revalidation after parent integration remain required. No main merge, deployment, runtime enablement, actual grant or billing change.

## 2026-12-28 — stacked parent reconciliation

Integrated exact parent #300 14fd0078dbe02a113b590d7b2b35055db50fbb8e into exact feature 652b335a2bb9afe1ac2838d95a9c25a50883878b. Resolved three conflicts additively: static checks and application/startup composition retain wallpaper configuration alongside default-off shared chat lifecycle. PostgreSQL repository and fixture merged cleanly. Static, public-boundary, staged diff, PostgreSQL fixture syntax and 49/49 focused tests PASS, including HTTP auth, session isolation, optional pilot startup, wallpaper and supervised billing. Full hosted PostgreSQL and exact-head CI remain required. Source-only synchronization, no merge into main, runtime, wallet or permission changes.

### 2026-12-28 — parent synchronization
Merged exact session service parent a25ac6f. Preserved shared accounting, migration history and full browser shards; source-only, no activation.
