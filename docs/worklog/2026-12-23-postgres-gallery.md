# PostgreSQL migration — gallery repository (#102)

Baseline a97e26f81825f3373ede10a30dc5fcbb813c46ed, stacked on #107.
Scope: native gallery reads/writes, authorization-scoped SQL, external immutable files,
quota and sequence accounting, transactional canonical outbox, trash and album transfer.
Acceptance: synthetic PostgreSQL 18.7 concurrent writes, exact bytes, scope isolation,
duplicate handling, dates, favorites, quota, transfer restrictions, trash/restore and
metadata purge. No runtime switch. Physical garbage collection and verified backup
remain explicit cutover gates: metadata purge must not be represented as physical
deletion while immutable unreferenced objects remain.
Read current Private-Universe AGENTS and Velvet AGENTS/routing; independent public repo
contract applies, no private data or production mutation. Existing owner issue #102.

## Evidence
- Implemented native gallery reads with role-scoped SQL, transactional uploads,
  deduplication, favorites, viewing state, dated filters, transfer, trash,
  restoration, and logical purge accounting. Canonical media outbox is written
  within the same SQL transaction; personal spaces do not enqueue remotely.
- Disposable PostgreSQL 18.7 integration 5/5 PASS, including concurrent same-file
  uploads, quota rejection, exact original and thumbnail bytes, range reads,
  transfer restrictions, logical quota recovery, workspace isolation and actual
  authenticated HTTP gallery routes. Numeric IDs shared by two workspaces
  resolve only to the authenticated workspace's own bytes.
- General server suite 109 PASS / 0 fail / 1 integration-only skip; separate
  native PostgreSQL run passed. Syntax, public boundary and diff checks PASS.
- No production switch or data modification. Physical orphan cleanup, durable
  backup/restore, remaining app repositories and relay acceptance required.
