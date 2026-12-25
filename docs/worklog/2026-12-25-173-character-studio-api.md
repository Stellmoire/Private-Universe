# Studio API — #173
Date: 2026-12-25
Baseline: 1825b220842c7eaa73c01154bf258d2f0345d5db
Branch: feat/173-character-studio-api
Depends #170/#172.

Before implementation: add exact authenticated routes for private draft and version management, off by default. Separate future personal admission; no UI, paid calls, credentials, inference or production changes. Preserve original public dossier and Tact. Acceptance: owner/coauthor/reader, guest/self, cross-workspace, disabled flag, conflict, invalid payload and revocation tests; exact-head hosted CI. Local full checkout not available; no live acceptance. Runtime migration is a coordinated prerequisite. No claim of atomic revocation with in-flight transaction: current session and grant checked before dispatch and response; future changes to grant persistence require transaction-level integration.
