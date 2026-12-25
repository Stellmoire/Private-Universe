# Character Storage — #171

Date: 2026-12-25
Owner issue: #171 (depends #169/#170)
Baseline: 7ab2c2722aa17832ab653dc1b92dd704243ccf8a
Branch: feat/171-character-storage

## Before implementation
Goal: persistent private character drafts and approved versions in existing PostgreSQL workspace isolation.
Scope: new tables, explicit offline migration, native backup/import compatibility, scoped repository and synthetic disposable fixture coverage. No HTTP, UI, providers, paid requests, public access changes or production migration.
Acceptance: both tables provisioned in all workspaces, transactional CAS, immutable historical versions, denial of unrelated actors/guest/self, approved snapshots included in native restore, check/apply rejects mixed state. Existing app paths unchanged, coordinated rollout required.
Risks: old app cannot start on new schema; prior release backup/restore and stopped writers are required. No automatic migration or rollback. Limits chosen conservatively pending actual workload.

## Evidence
GitHub connector read exact base. #170 CI run 51803158392 passed. Local checkout not available (DNS failure in isolated shell); PostgreSQL and full tests require exact-head hosted CI. No live changes. Stacked draft PR pending dependency merge.

## Sync with #159
2026-12-25: previous storage exact-head CI PASS (51804041754). Main advanced to #159, so replayed only #171 changes on synchronized core c829e46b5b031751addb07022c5e301525535e15, preserving ledger schema/upgrade, remote recovery, scripts and tests. The personal ledger upgrade must precede character storage upgrade using its matching release. New exact-head CI required.
