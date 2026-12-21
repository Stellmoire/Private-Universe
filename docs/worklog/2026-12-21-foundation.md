# 2026-12-21 · Foundation (Issue #2)

## Before
Base: 1ac0c074b9767dd26a02efa765f83272c674bcbc. Branch: feat/2-isolated-mini-app. Parent #1.
Implement a bounded first slice in the independent repository: token-free Telegram identity, author/reader role checks, isolated database, fictional phone picker, gallery and original viewer, synthetic tests and hosted CI. Do not access production data or modify existing bot configuration. Public source only. The first local install hit a full temporary filesystem; only the task-owned checkout was copied to an isolated directory and dependencies reinstalled.

## Acceptance
Verified synthetic signatures, role enforcement, protected media access and exact original bytes; hosted CI and actual client/HTTPS acceptance tracked separately. No production deployment. Record test evidence and PR lifecycle once available.


## Local evidence
Node 22.22.1. Syntax checks and synthetic API/auth/storage suite passed (12 tests). Production dependency audit returned zero known vulnerabilities. Browser test is present; local launch was blocked by a missing system shared library. No system libraries were installed; hosted Ubuntu CI must run the browser test. No production data was accessed or published. Runtime uses SQLite BLOB storage for this bounded first slice; capacity/backup/real-client acceptance remain outstanding.

The complete local workflow is preserved on a task-owned local branch. CLI workflow publication was denied by GitHub authorization; no unverified merge.
