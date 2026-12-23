# PostgreSQL migration — isolated schema and offline import (#102)

Stacked on export branch fix/102-migration-bundle, commit 2de67d2a5bca7e15c6962f4298d73e5dee7af462 (PR #103). Branch fix/102-postgres-import.

## Scope before implementation
- Static reviewed PostgreSQL schema, generated from neutral fixtures only and checked in as code; never execute SQL from a private export.
- Dedicated Velour database, separate per-workspace schemas, registry of full workspace digests, exact keys/sequence states and deferrable foreign keys for cyclic references. Original/thumbnail files remain private external objects; no bytea media payloads.
- Import only into an empty PostgreSQL 18 database named velour, in a single transaction with explicit target confirmation, non-superuser owner and digest/count checks; no automatic create database, live deployment, relay activation or Diamond changes.
- Test against a disposable local PostgreSQL 18.7 container with generated data only. This is not a runtime adapter or cutover.

## Implementation and evidence
- Added static canonical/personal DDL, indexes and deferred foreign keys, restricted-target transactional importer with per-row readback, file SHA-256, sequence initialization and scope registry. pg dependency pinned in lockfile; no runtime store replacement.
- Offline importer tests: 2 passed (tampered manifest and wrong target rollback); 1 real PostgreSQL integration test skipped. Syntax PASS. Local WSL PostgreSQL 18.7 synthetic container started; tool security blocked the separate restricted-role setup/test call. No claim of successful PostgreSQL integration or schema acceptance; test container is disposable and removed after inspection. No production or Diamond mutations.
- Remaining: real PostgreSQL 18 integration acceptance, all application repository and worker changes, independent object lifecycle/backup, cutover rehearsal, production approval.

## Follow-up acceptance work
Use a reproducible synthetic Docker fixture with no network, no published port,
no production credentials and a private Unix socket. Pin PostgreSQL 18.7 image
digest, create only a restricted owner in this disposable database, run actual
integration tests and remove only the fixture. Add a hosted CI gate if local
acceptance succeeds.

- PostgreSQL 18.7 synthetic integration: 3/3 PASS, 0 skipped. Confirmed transactional rollback on modified media, workspace isolation, byte hashes, ACL flags, uncertain receipts, topic identity, sequence high-water marks and FK enforcement; wrong database/non-empty target rejected.
- Initial Docker exec attempt failed because the WSL /tmp tmpfs is full. Replaced that test harness approach with the networkless, private Unix socket fixture; no shared files or unrelated containers removed. Image startup changes socket directory mode, corrected only in the newly allocated private fixture. All test containers cleaned up.
- Proposed a hosted CI integration step, but GitHub rejected the workflow update because the OAuth credential lacks workflow scope. Kept the workflow change in local branch local/102-postgres-ci-pending; not published or enabled. The local fixture and actual 3/3 acceptance are published separately. No permission change.
