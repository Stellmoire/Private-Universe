# PostgreSQL migration — restore acceptance (#102)

Baseline 5035916a42173d48f3ca39458112d3b1b1323dd9, stacked on #115.
Current repository AGENTS and Velvet routing read.
Scope: read-only orphan inventory test with generated media and explicit
opt-in restore acceptance using a separately provisioned disposable fixture.
No quarantine apply, additional database provisioning, live restore or
production actions through RDC. Previously blocked operations remain gated.
Verify source/restore table digests, sequence states and all media descriptors
by a fresh native backup. Tests must report when independent restore was
not executed; no production readiness claim from a skipped test.

## Evidence
- Real disposable PostgreSQL 18.7 read-only inventory test: exact candidate
  counts/bytes, private scope, age exclusion, invalid confirmation and
  overlapping-root rejection. Original and thumbnail remain intact.
- Prepared opt-in independent format-2 restore test and exact re-export
  comparison. Guard requires a different private local socket and restricted
  empty fixture. No second fixture was provisioned or modified.
- Test harness nesting issue caused an initial hang; corrected the test
  context, stopped only the owned test process, and reran successfully.
- Native suite 11 PASS, 0 fail, 1 independent restore skip. General suite
  113 PASS, 0 fail, 1 integration-only skip. Restore-comparison unit tests
  2/2 PASS; syntax/public boundary/diff checks PASS.
- Quarantine apply and independent restoration remain unverified. Operator
  fixture procedure documented; no production or Diamond actions.
