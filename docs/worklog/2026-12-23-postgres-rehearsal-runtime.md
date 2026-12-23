# PostgreSQL migration — rehearsal runtime (#102)

Baseline 25608b1a6ee95785916c0ed83aa15f7ff438154a, stacked on #112.
Read current Private-Universe AGENTS and Velvet routing/AGENTS. Independent
public repository rules apply. Maintenance integration and independent
restoration remain blocked; this slice does not execute those operations.
Scope: select native PostgreSQL explicitly in a local test-only runtime,
verify existing schema/roles/workspace registry and media accounting before
listening, expose truthful health and close pool on shutdown. No production
backend activation, no live relay in rehearsal, no database provisioning or
migration, no access to Diamond. Existing SQLite startup remains default.
Acceptance: fail-closed configuration unit tests, native disposable fixture
startup/health, general regression. Restore acceptance remains mandatory.

## Evidence
- Explicit PostgreSQL rehearsal mode is guarded by test-only environment,
  loopback HTTP bind, local media mode, private Unix socket, restricted
  database and separate media root. SQLite stays the default.
- Startup checks registered workspace schemas and database media accounting;
  this is not full media readback verification. Health checks database
  connectivity; shutdown awaits pool close.
- Local config/health tests 2/2 PASS; native disposable PostgreSQL integration
  9/9 PASS including adapter initialization. General suite 111 PASS, 0 fail,
  1 integration-only skip; separate native suite passed. Syntax/public
  boundary/diff checks PASS. No standalone production process acceptance.
- #112 quarantine and independent format-2 restore still unverified.
  No blocked maintenance operation was attempted through another route.
  No Termius intervention, production mutation or Diamond access.
