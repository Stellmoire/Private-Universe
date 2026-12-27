# #278 — shared AI session HTTP boundary

Date: 2026-12-27
Base: f6993a7fa59c3e91383bc17425032778e1345be5 (stacked on #300)
Branch: feat/278-ai-session-http
Owner: #278

## Before implementation

Read current main ad089e1b, Private Universe AGENTS.md, #278, preceding session worklog and exact app, main, auth, private AI routes and test fixtures. #300 full hosted CI 52071435062 SUCCESS. Source-only dependent slice; previous protected operator panel irrelevant, refused sudo not repeated.

Expose catalog/list/create/read/delete via separate exact /api/personal/ai/shared routes, explicit default-off lifecycle mode, PostgreSQL personal Studio only, no coexistence with legacy paid pilot until admission integration is complete. Reuse cookie authentication, origin checks, user admission and current session checks; never derive actor from body. No auto-provisioning via these endpoints. Strict payload size and shape, generic error mapping; no send or wallet endpoints. No role promotion. Test both authorized principals, disabled mode, malformed routes, origin, revoked session, no inference, preservation of legacy route. No actual activation, migration, production mutation or merge.
