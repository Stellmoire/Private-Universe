# #326 — immutable candidate dependency preflight

Base: 8c5bed75532260c99ed106be582e9257d9d46f9c.
Owner issue: #326. Branch: ops/326-forward-hold-recovery.

## Before changes
Reuse the established Velvet delivery pattern: exact CI, immutable image
and preflight before quiescence. Keep Velour's existing release controller,
protected configuration, migrations, backup and signed recovery protocol.
The bounded source-only change covers the scoped storage dependency check
missing from the existing ServerHost preflight. It is not a new controller,
an authorization to deploy, or a mechanism to resume an older runtime.

## After changes
The candidate image invokes the existing Relay transport's verifyIdentity
before the old application is stopped. Only the three scoped identity
values enter the temporary non-root read-only container on the existing
Relay front network. No production database, media mounts, app startup,
Telegram writes, credential logging, or persistent configuration changes.
Missing/ambiguous configuration, wrong image, unsuccessful identity,
unexpected output, and cleanup errors fail closed. Local storage needs no
Relay probe.

Evidence: 26 server-host tests and 44 compatible-release tests PASS on
the local source checkout. These are neutral adapter tests, not actual
authorized live acceptance. The held production candidate and original
journal remain untouched. Independent recovery source registration and
supervised forward recovery remain separate operations.
