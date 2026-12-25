# Model Gateway — #180
Date: 2026-12-25
Baseline: 18b3bb32608bf0a27afcb9d8371d6707e855c0b1
Branch: feat/180-model-gateway
Dependencies: #169/#171/#173/#175/#177.
Before implementation: bounded provider-neutral gateway with default-off admission, trusted registry, streaming transport consumption, cancellation/deadline/concurrency, pre-dispatch reservation, actual usage and uncertain reconciliation. No live provider, paid calls, credentials, persistent ledger, chat endpoint or production changes. Acceptance: synthetic unit tests and exact-head hosted CI. Assumptions: transport honors cancellation; durable accounting service and upstream session admission are future integration prerequisites. Buffered output avoids exposing raw provider deltas before output-policy integration.
Evidence: current synchronized parent read via GitHub. Local full checkout not established; CI required. No live acceptance.
