# #326 — Deliver explicitly approved conservative UI candidates

Baseline: `22c0aaeb41d1d994881ab3361c50ac19006ef392`. Owner #326, recovery #263. Independent repo AGENTS and relevant code/epoch documentation reviewed. Velvet quality ledgers do not attest this repo.

## Before implementation

Timer is installed and succeeding, current production has an ordinary independently restored snapshot but no independently reviewed fast-path epoch. Fix concrete first-release blocker: staged UI requests without an enrolled recent policy can be described and delivered through the existing fresh protected approval policy, without separate manual activation. Reuse existing conservative transaction, current exact source/image/config and approval binding, fresh independently verified capture, paired actual no-op schema probes and accepted successor refresh. Never fallback from a configured recent or reviewed legacy policy; never issue or renew approvals. No automatic trust creation, new services or runtime mutation in this PR. Tests: exact binding, missing/stale approval, policy drift, capture failure, accepted successor and dispatch boundaries. Actual deployment and fast repeated recovery continuity remain separate gates.
