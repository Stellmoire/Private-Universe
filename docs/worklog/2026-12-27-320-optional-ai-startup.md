# #320 — Isolate optional pilot startup from core availability

Baseline: aebd28cfe770d864097d466243f94a42ca225b51. Branch: fix/320-optional-ai-startup. Related #222, #263, #278. Private launcher may reject expired evidence before the server starts; strict pilot startup can reject stale approval or accounting. Add explicit lazy trusted assembly and process-lifetime fail-closed degradation for AI only. Preserve strict stock startup, all existing gates and core validation. No real configuration, secrets, provider calls, activation, merge or deployment. Private launcher migration and live acceptance are separate.

Tests: optional assembly rejection, missing/malformed/expired evidence, off/unknown mode, valid startup and expiry dispatch guard; existing strict admission tests remain.

Implemented: explicit lazy prepareAIDependencies entrypoint; strict stock entrypoint retained. Rejected private assembly or strict admission leaves privateAI absent for process lifetime, without retry or activation. Fixed warning contains no private detail. Core database, storage, authentication and HTTP startup remain outside the optional boundary. Existing private launcher must migrate its evidence checks into this callback; source support alone does not change installed launchers.

Verification in isolated Stell-PC-WSL checkout: Node focused tests 5/5 PASS; npm test 300 passed, 2 skipped, 0 failed; disposable PostgreSQL suite 31 passed, 1 skipped, 0 failed, including two real cold process starts with denied optional assembly, healthy core, owner and reader ACL, absent AI capability and 404 AI routes. Syntax, public boundary (488 tracked files) and diff checks PASS. No real provider traffic or production mutation. Hosted exact-head CI and separate private launcher/release acceptance pending.
