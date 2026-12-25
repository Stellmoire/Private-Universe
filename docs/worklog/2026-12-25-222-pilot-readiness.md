# Selected-character pilot release preflight — #222
Date: 2026-12-25
Baseline: f754c6c7c439a7f436680b1bb17c850fdf3f622d
Branch: feat/222-pilot-readiness
Before implementation: operator-only read-only PostgreSQL preflight for first GPT pilot release, exact registry/layout check allowing only uniform missing cache table as pending, owner personal workspace and approved personal non-guest adult character readiness, existing durable accounting/cache validation, aggregate output without identifiers or private text. No DDL, provisioning, provider requests, secrets in logs, deploy, automatic activation, or changes to existing production runtime. Test on disposable PG: cache pending/current, mixed layout rejected, no workspace created, actual approved snapshot and budget reporting. Refs #222/#224, #218/#220. Prior read-only RDC observation recorded in target worklog; GitHub rules and current schema/storage/release modules consulted. No new production reads or mutations in this slice; independent quality registry not verified. Exact-head CI required; readiness does not replace backup/restore, offline migration, provider approval, explicit spend authorization or runtime wiring.

2026-12-25: sync with merged target pin #224 at 308bd61fc2ef61a9a20d41d46413902b5d2122f4; no overlapping files. Exact-head CI required.
