# #222: Reviewed direct WaveSpeed dependency assembly

Date: 2026-12-26
Branch: feat/222-direct-operator-assembly
Canonical owner: #222 (closed private character pilot).
Base: c30a6d3e9fbb8347c8ada5a97980feaf8190e7b5 (stacked #247 exact head, hosted CI PASS). Its base #243 is also green at f2d4c939d55f57dd9ed4ad1b37b730c59c837dfc. Current main at time of preflight: 129a544b4fc3945160c51a1c8d73431911a54045.

## Before implementation
User selected provider-direct WaveSpeed GPT with no secondary Content Moderator Text or Qwen3Guard for the initial owner-only pilot. No paid request, deployment or merge is authorized by this request. Existing policies (server/pilot-direct-policy.mjs) and conservative full-reservation accounting (server/pilot-input-budget.mjs) are separate, requiring private operator code to bind an identical config safely. The stock command deliberately fails closed with no trusted dependencies. Implement a **pure, explicit assembler** validating the exact version-3 provider-direct model, pinned target, tokenizer ID, framing bounds and both operator review callbacks before returning the two policy/tokenizer dependencies. No default trusted verifier; never autoimport executable code from env or accept browser credentials. No actual API key, account details, real character data, database reads, provider calls, environment mutation, image builds or deploy.

Risks: an injected always-true verifier is not proof of actual model/billing/privacy evidence; source must not manufacture one. Runtime still requires protected expiring approval and independently reviewed private entrypoint. Provider-side restrictions remain. The conservative input budget only works if its byte-framing upper bound has independent evidence. Runtime and migration gates remain separate.

Tests: synthetic safe construction and rejection of missing/wrong config and callbacks; no moderator invocation, preserved reviewed fingerprint through both callbacks, exact model/target, malformed context, cancellation, stale evidence, and no startup/provider/network effects. CI full exact head needed. Keep #244 deferred; source #243/#247 and main untouched.

Read: Private Universe AGENTS.md; Velvet AGENTS.md and docs/operations/CHATGPT_TOOL_ROUTING.md from prior preflight; #222/#235 and current PR state; private-ai startup, runtime, WaveSpeed adapter, pilot policy and input budget, their synthetic tests and docs. No new Code Helper/Health scans: repo has its own independent contract; quality catalogs are Velvet-specific and not claimed clean for this repository.
