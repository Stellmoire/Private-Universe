# PostgreSQL migration — backup verification (#102)

Baseline 9c8a748669e9449ecdaedc92336b1c974e1e5a9d, stacked on #113.
Current AGENTS and routing read; independent Private-Universe contract applies.
Scope: read-only native backup verification on the existing disposable fixture,
with per-table parity, exact media bytes, sequence state and excluded sessions.
No quarantine apply, additional container provisioning, live restore or
production actions. The previously blocked operations remain out of scope.
Acceptance: real PostgreSQL fixture backup, exact row/byte/hash checks and
general regression. Independent format-2 restore remains a separate gate.

## Evidence
- Real backup test exposed incorrect pg Client.query parameter arguments in
  two metadata queries. Fixed both to use parameter arrays.
- Disposable networkless PostgreSQL 18.7 suite: 10/10 PASS including native
  format-2 backup. Verified exact metadata rows in every scope, per-file and
  manifest hashes, original/thumbnail descriptors and sequence state; live
  synthetic sessions excluded from backup and retained in source.
- General regression 111 PASS, 0 fail, 1 separate integration skip; syntax,
  public boundary and diff checks PASS.
- Independent format-2 restoration and quarantine application not executed
  (previous tool security block); no production mutation, additional database
  provisioning or Diamond access. Backup creation is verified, recovery is not.
