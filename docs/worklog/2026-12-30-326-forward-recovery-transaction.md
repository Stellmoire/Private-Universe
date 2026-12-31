# #326 — exact forward recovery transaction

Base: d80a595bafe689186d292e785f5cc0a40fdeff9b (stacked on #389).
Owner issue: #326. Branch: ops/326-forward-recovery-transaction.

## Before changes
Forward-only health HOLD protects the retained old image and stopped target. Historical signed backup predates the failed target start and is not proof of current data. Implement a bounded internal transaction with two stages: fresh target-bound capture and explicitly approved exact-target resume. Reuse the release lock, native evidence, signed offsite verifier, approval receipt, existing smoke and containment contracts. Preserve original journal and block ordinary releases until separate protected reconciliation. No live adapter dispatch or permission changes.
Acceptance: positive and negative neutral tests for stale or wrong proof, config/schema/data drift, concurrent operation, approval replay, interrupted start, failed smoke, and durable original journal preservation. Actual snapshot helper capability and protected host integration remain separate.

## Protected crash capture integration
This slice adds a fixed capture-only operator mode under the existing lock.
The previous read-only HOLD review is factored so a transaction never acquires
its own lock twice. The exact stopped target's state and protected source
configuration are also bound to the review. A distinct short-lived root-owned
capture permit binds the complete review, exact helper digest and target
container; it cannot authorize resume. The pinned private helper must supply
explicit failed-target quiescence and snapshot capabilities, no fallback to
clean-stop snapshot, no alteration of the Docker exit status. The output is
checked against actual native tree and SQLite logical digests, including
ownership, no sidecars, and repeated containment/quiescence. Publication uses
the existing signed independent restore path with the target revision/ID.
The source-only implementation does not supply or install the private helper,
does not issue the permit, does not call live recovery, and does not add a
production resume entrypoint. Actual helper support is unverified.

Validation: local Python 3.12 focused suites 131/131 PASS (7 failed-target capture, 6 capture reconciliation, 16 forward transaction, 44 compatible release, 11 approval, 33 server host, 14 launcher). No production data accessed.

## Hosted test entrypoints
Exact previous head CI 7/7 passed, but the two new Python suites were not registered in the existing explicit Node wrappers. Add both registrations so the unit lane invokes them. Local Node 22.22.1 ran the complete compatible-release and release-offsite wrappers: 16/16 subtests PASS, including both new Python suites. Hosted CI for this change is separate. No runtime or host mutation.

Hosted run 52759376116 exposed a neutral fixture ciphertext file created with the runner's default umask 022. Reproduced 11 errors locally under umask 022, explicitly restricted the fixture file to 0600, and reran all 16 forward transaction tests successfully. Production permissions checks remain unchanged.

## Held schema probe integration correction
Base 5e878c847626c6eb493b20ffabbaeb38b9b3c11d; owner issue #326. Observed installed read-only describe failing at release_schema_probe.command clean-stop predicate when the held target has exit 1. Scope: use the already attested cleanly stopped predecessor solely as the equivalent database socket/config witness; probe still executes the exact target image, with both containers contained and all existing checks intact. Regression must execute the real command builder with a failed target and a clean predecessor, reject changed configurations, and retain the original clean-stop gate. No production changes, activation, credentials, or backup helper changes.
Regression RED reproduced the exact installed stack at release_schema_probe.command; GREEN 34/34 server host and 8/8 schema probe fixtures. Actual probe command builder exercised against neutral socket and password fixtures, simulated execution only. Git diff --check PASS. No live changes.
