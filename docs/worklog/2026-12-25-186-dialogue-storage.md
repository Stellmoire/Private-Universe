# Dialogue Storage — #186
Date: 2026-12-25
Baseline: 3e875e8f790855923b66d8bbc5919991e3b35701
Branch: feat/186-dialogue-storage
Depends #183/#185.
Before implementation: personal PostgreSQL table, strict session contract, revision CAS, no reuse after logical deletion, bounded quotas and verified native import/restore integration; offline migration after previous releases. No routes, model calls, ledger, production writes, or canon changes. Acceptance: disposable database upgrade, concurrency, restart reads, cross-scope denial, tombstone, pending state and independent native restore parity; exact-head hosted CI. Decisions: 64 active / 4096 IDs / 8 MiB per workspace. Tombstones retain no transcript; older backups require retention/reconciliation. Local full checkout not established. No live acceptance.

2026-12-25: replayed dialogue migration and fixture on current combined release migration; preserved existing deployment and dossier changes. Prior CI 51809981129 passed; repeat CI required.
