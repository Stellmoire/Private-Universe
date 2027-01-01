# #326 — Deliver explicitly approved conservative UI candidates

Baseline: `22c0aaeb41d1d994881ab3361c50ac19006ef392`. Owner #326, recovery #263. Independent repo AGENTS and relevant code/epoch documentation reviewed. Velvet quality ledgers do not attest this repo.

## Before implementation

Timer is installed and succeeding, current production has an ordinary independently restored snapshot but no independently reviewed fast-path epoch. Fix concrete first-release blocker: staged UI requests without an enrolled recent policy can be described and delivered through the existing fresh protected approval policy, without separate manual activation. Reuse existing conservative transaction, current exact source/image/config and approval binding, fresh independently verified capture, paired actual no-op schema probes and accepted successor refresh. Never fallback from a configured recent or reviewed legacy policy; never issue or renew approvals. No automatic trust creation, new services or runtime mutation in this PR. Tests: exact binding, missing/stale approval, policy drift, capture failure, accepted successor and dispatch boundaries. Actual deployment and fast repeated recovery continuity remain separate gates.

## Implementation and evidence

The fixed delivery service now exposes an exact fresh-schema-v2 approval binding for a staged UI request without `recent` or legacy `review`. An absent or stale approval returns APPROVAL_REQUIRED with an explicit fresh independent restore requirement. Only matching approval activates the existing locked fresh recovery transaction, paired no-op schema observations, signed recovery verification, and accepted capture successor refresh. The configured recent route is never downgraded and UI_RECOVERY_REQUIRED remains HOLD/wait. No approval issuance, schema mutation or new service. Legacy supervised CLI remains intact.

Isolated checkout `3fdcb5fc214df31f5ab6c640fc5cf805beeb9673`: 58/58 server, 48/48 compatible, 5/5 CI host tests PASS. Subsequent commit `55710b5a38e92afe6f96d0874d573d3ece0b0a84` adds direct host helper coverage: 49/49 compatible PASS; total 112 relevant tests, unchanged server/CI host source since first run. Tests exercise absent/stale approval, policy drift, capture HOLD, exact fresh proof callback, paired schema checks, accepted successor and refusal to downgrade recent requests. No production mutation. Actual first automated UI switch remains untested. The faster no-new-restore route still needs independently reviewed epoch coverage and continuity; this conservative route is not that optimization. Hosted CI pending.

## Pre-merge cumulative live-to-main regression

The actual current live-to-candidate cumulative diff includes `ops/release_ci_host.py` from #426. It is not in the exact private-operations allowlist used by compatible UI planning. This would HOLD the first real UI release even though the file is part of the reviewed protected operator, not the application image. Before merging, add only this exact already-reviewed module to PRIVATE_OPS; do not broaden to an ops prefix or change the unchanged backend/build tree gate. Add a fixture proving an intervening CI-only change followed by UI is accepted, while an unknown ops path and backend change remain rejected. Validate the actual cumulative Git diff with a neutral CSS-only change in isolated checkout, not production.
