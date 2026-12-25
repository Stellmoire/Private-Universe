# Studio API — #173
Date: 2026-12-25
Baseline: 1825b220842c7eaa73c01154bf258d2f0345d5db
Branch: feat/173-character-studio-api
Depends #170/#172.

Before implementation: add exact authenticated routes for private draft and version management, off by default. Separate future personal admission; no UI, paid calls, credentials, inference or production changes. Preserve original public dossier and Tact. Acceptance: owner/coauthor/reader, guest/self, cross-workspace, disabled flag, conflict, invalid payload and revocation tests; exact-head hosted CI. Local full checkout not available; no live acceptance. Runtime migration is a coordinated prerequisite. No claim of atomic revocation with in-flight transaction: current session and grant checked before dispatch and response; future changes to grant persistence require transaction-level integration.

2026-12-25 sync with #159 via storage 359378e178799a210fe7ed52f72069af162680f6: retain current main runtime flags, recovery and disposable fixture tests. Previous CI 51804412479 passed; new combined head CI required.

2026-12-25: #16 Telegram-primary canonical recovery entered main 64b59448b052cba8cb1b3b2a4a55b20202938c75. Replayed Studio flag and scoped HTTP tests on the current main files; existing canonical recovery retained. Prior exact-head CI 51806144202 passed; repeat CI on new head.
