# Consolidated Velour PostgreSQL acceptance (#102)

Baseline b2cd79ad1baf5f6727dbdbdfbd4477498f72e901, PR #116 against
main 60581824c51daeef23ba5028f2cffd5f736a67a9. Current AGENTS/routing read.
Scope: simplify independent recovery acceptance to two sequential uses of the
existing disposable single-container harness (no concurrent extra database,
new provisioning mechanism, privilege change or production access).
Retain only a private synthetic backup between runs. Restore to a new empty
fixture, compare all metadata/media and sequence states using native re-export.
Do not enable quarantine application or production cutover.

Independent sequential recovery: PASS. The first existing disposable fixture
produced a synthetic format-2 backup and stopped. The next empty fixture
restored it and produced an identical re-export, including table bytes, object
bytes and identity state, then passed repository startup/health checks.

Extend this same candidate with explicit production-capable private Unix-socket
connection configuration and an offline native backup entrypoint. No live
activation, no new database provisioned, no relay mode changed. Runtime must
refuse unapproved selection, ambient credentials and nonprivate secret files.

Production-capable selection and native backup CLI implemented; SQLite remains
default. Private Unix socket, explicit cutover flag and operator-owned private
password file required. No ambient credentials, TCP host or automatic fallback.
Actual production SCRAM configuration, source-data migration, live relay and
cutover/rollback still require operator acceptance. Quarantine apply remains
disabled operationally (no app path or CLI).
Local general regression: 113 PASS / 0 fail / 2 integration-only skips.
Source native suite 11 PASS / 0 fail / 1 optional simultaneous-restore skip;
separate sequential native restore 1/1 PASS, including explicit production
adapter selection against synthetic data and unsafe password-mode rejection.
The fixture uses isolated local trust; not a production SCRAM acceptance test.
Production read-only check: old SQLite revision healthy, 69 GiB host free.
No production writes. No change to Diamond, shared bot, relay or DNS.
