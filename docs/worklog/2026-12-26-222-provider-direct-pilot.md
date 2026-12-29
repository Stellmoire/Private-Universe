# #222: Direct WaveSpeed pilot without separate content moderator
Date: 2026-12-26
Branch: feat/222-provider-direct-pilot
Baseline: a1b6a2e053ea0618d5be4459909cd9394539909a (integrated PR #243 exact-head CI PASS)
Owner issue: #222. User explicitly chose to omit WaveSpeed Content Moderator Text / local Qwen3Guard from the first owner-only pilot and send directly to the configured WaveSpeed GPT model.

Preflight: read Private Universe AGENTS.md; Velvet AGENTS.md and docs/operations/CHATGPT_TOOL_ROUTING.md; #222/#243/#244; current main 9f7cb5c5858d5281bea33057cfcd054e9d765217; previous pilot policy, runtime, protected startup and fixtures. #244 remains an optional offline classifier acceptance candidate, not required for direct mode.

Bounded change: add schema-3 explicit, fingerprinted contentHandling='provider-direct' selection, distinct operator-supplied direct dialogue policy without separate moderator calls; preserve owner-only pinned target, server ACL, explicit field grant, history/memory/lore privacy, UTF-8/length/shape validation, protected expiring operator approval, reviewed provider/privacy/terms evidence and budget accounting with no auto retry. No provider safety bypass or promise of unrestricted output; WaveSpeed provider terms and own protections still apply. The generic moderated policy stays available but may not be used for a provider-direct config. Validate fail-closed mode mismatches in runtime and protected startup. Use synthetic tests only; no real user data, paid requests, deploy, privileges, or source-PR merge.

Acceptance: new policy tests for matching/mismatching exact fingerprint, correct auth/target, malformed context, cancellation, provider-only path with zero moderator calls; integration tests verify runtime refuses wrong mode and startup retains guarded binding. Exact-head hosted CI required. Merge/deploy and paid pilot require separate approval and operational review.

## Reconciliation after new main
New main 9f7cb5c5858d5281bea33057cfcd054e9d765217 adds Telegram Local Bot API large-upload support, changes six AI-shared files. Source integrated base #243 reconciled exact main on ee37567e5e1f49b691f21b7de53bff5bd2ddbec6 with independent CI pending. This branch preserves direct-mode code and will add that updated base via feature-only two-parent merge, preserving safe media contract and direct GPT mode. No main, source PRs, deployment, actual moderator, credential, real data or paid inference changes. Both #243 and #247 must pass new exact-head CI before further delivery; prior green results are historical.
