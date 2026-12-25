# #222: closed-pilot dialogue policy adapter
Date: 2026-12-25
Baseline: 25f649f5092a2de288f550485470a478bfaaea68
Branch: feat/222-dialogue-policy-contract
Before implementation: wire a fail-closed, exact-plan policy adapter for existing trusted startup hooks, with explicit reviewed evidence and a separately injected local moderation implementation. Check input, complete context, output, scope, target, cancellation, bounded timeout, strict decisions. No real data, external requests, provider choice, credentials, production activation or migration. Neutral unit tests; hosted CI required. GitHub AGENTS, Velvet routing, #222, startup/runtime/gateway/compiler and #230/#231 status read. #230 exact-head CI success; #231 in progress at preflight. Existing code remains default off. Real moderator, tokenizer, review evidence and deployment remain separate gates.
