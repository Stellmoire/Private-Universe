# Velour scoped storage relay — #16

Plan: remove direct access by the independent archive application to the shared bot token and bot-wide local media tree. Keep local-only mode and current data intact.

Actual: a separate trusted relay service owns a distinct durable topic and media-receipt journal and the Telegram transport. App-to-relay authentication uses a dedicated random key and a fixed internal endpoint. The four allowed operations are identity, stable device topic creation, exact-hash document upload to a known registered topic, and retrieval by exact confirmed receipt. No arbitrary Telegram methods, paths, polling or deletion. One operation at a time; bounded input/output and identity checks. Duplicate originals reuse receipts, uncertain sends remain blocked for reconciliation. The app supplies stable device identity, not a trusted arbitrary topic registration. Previously confirmed topic bindings require trusted offline import before activation. Runtime default remains local; existing local originals retained.

Evidence: 23/23 focused WSL tests and public-boundary check passed on initial implementation; final exact-head CI required. Tests cover credential failure, unknown routes, foreign topic/reference, stable topic, imported existing topic, cross-device original deduplication and uncertain sends. Deployment documentation records separated network, environment, journal and mount boundaries.

Remaining: offline import operator procedure and independent journal backup, real isolated relay/Local Bot API synthetic >20 MiB test with separate test identity, readiness/rollback and coordinated same-token consumer changes in the existing bot's own repository. No production mutation or bot token copied into archive. Keep live storage disabled until acceptance.
