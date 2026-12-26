# #235: schema registration and offline upgrade
Date: 2026-12-25
Baseline: 92b404bbe170bb67ee5a7c9399eb7b283586e98e (stacked #237 exact-head CI success; not merged)
Branch: feat/235-interlocutor-schema
Before implementation: register private-only interlocutor tables, FK/indexes, repository wiring, verified old-bundle omission and native backup compatibility, offline check/apply with all-or-none layout and prior cache upgrade compatibility. Preserve historical additive migration tests; test new migration, restart, backup and restoration using disposable PostgreSQL only. No live DDL, production activation, secrets, real user profiles, provider calls, or paid requests. Read repository AGENTS, #235, current main 25f649f5, #236/#237, schema/import/backup/maintenance/runtime/repository and disposable restore contracts. Main remains unchanged. API/UI and dispatch revalidation remain separate slices.
