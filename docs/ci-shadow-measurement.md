# CI shadow measurement and operator evidence (#326)

The CI observation workflow records the exact tested checkout and observed
toolchain in an attempt-specific artifact. It does not replace any check,
approve a merge, authorize a deployment, or prove a production runtime image.
A successful main push remains required. This procedure is for reviewed local
source and the existing authorized GitHub CLI, not a production host.

## Inspect a completed run

Fetch current main and the reviewed PR merge object before the PR is merged.
Do not check out or execute code from a receipt or downloaded archive.
Use the known repository and PR number; keep the exact tested Git object
available locally for subsequent comparison.

    python3 -B -m ops.ci_parallel_inspect --repo . --run RUN_ID --event pull_request

The inspector independently obtains run and attempt-specific job metadata,
the six uniquely named receipts and their archives. It checks each archive digest,
the exact Git object, workflow and dependency fingerprints, and successful
steps. A missing artifact, unknown Git object, expired archive or changed
attempt requires full checks. Do not copy previous results into a new receipt.

## Measure a real PR/main pair

Choose an ordinary reviewed CSS/docs-only PR after observation is enabled on
main. Verify its terminal CI and exact tested tree; retain the tested merge
object. After the approved squash, fetch main, allow the full main CI to finish,
then inspect the push receipt and compare while that target is still current:

    python3 -B -m ops.ci_parallel_inspect --repo . --run MAIN_RUN_ID --event push
    python3 -B -m ops.ci_parallel_inspect --repo . --pr PR_NUMBER --pr-run PR_RUN_ID --push-run MAIN_RUN_ID

A candidate requires both terminal successful runs, exact PR/base/merge
association, identical complete tree, unchanged workflow and lockfile, and
matching observed toolchain. Direct pushes, workflow changes, other paths,
stale main, missing or divergent evidence require full checks. Toolchain
fingerprints are observations, not proof that external mutable inputs are
reproducible.

Record the PR and main run/attempt IDs, artifact digests, tested tree, decision,
job durations and queue times separately. Do not count a hypothetical avoided
job as actual savings. Even a matching pair explicitly denies permission to
skip checks or deploy. A separate reviewed rollout must preserve current
security/audit, source-policy, independent main and deployment checks, and
define freshness, reproducible inputs, and fallback behavior.

No production secrets, new access scopes, server changes or live actions
are involved in this measurement.

## Parallel topology

Six independent standard GitHub-hosted jobs run contracts/security, unit,
PostgreSQL and independent restore, two browser E2E shards, and Docker/relay checks.
The stable checks job requires success from all six lanes. Every lane
records its exact source and relevant toolchain in a separate schema-2
artifact named ci-lane-LANE-RUN_ID-ATTEMPT. These artifacts are diagnostic
only; the existing schema-1 comparison deliberately rejects multiple-job
runs. The parallel pair inspector now supports this topology for shadow measurement only.

Keep this workflow portable: no runner registration, persistent host,
custom scheduling service, dynamic routing, credentials or extra paid
runner class. Start with fixed lanes; only shard an observed bottleneck
when measurements justify the additional jobs. Measure elapsed wall time
(including queue), critical-path lane and total runner seconds separately.
The original full test suite is still mandatory on PR and main.

For the current six-lane topology, a reviewed local checkout can verify all
seven successful jobs, the six attempt-bound artifacts, exact Git source,
and wall/runner time with one read-only command:

    python3 -B -m ops.ci_parallel_inspect --repo . --run RUN_ID --event push

Use pull_request for a PR run; fetch and retain its exact tested merge Git
object before squash. Single-run inspection does not establish independent PR
association; paired inspection below adds that check. Neither mode authorizes
merge/deploy or reuse, and both reject missing,
stale or divergent receipts. It adds no CI job or production service.

## Parallel PR/main shadow comparison

For reviewed CSS/docs-only changes in the six-lane topology, retain the
exact PR merge Git object and fetch current main after the approved squash.
Use the same read-only inspector for both independently acquired attempts:

    python3 -B -m ops.ci_parallel_inspect --repo . --pr PR_NUMBER --pr-run PR_RUN_ID --push-run MAIN_RUN_ID

The comparison requires a current same-repository merged PR, independent
exact PR association (unique commit-associated merged PR lookup only when
the run association list is empty; never on conflicting metadata), squash
parent relationship, identical tested tree,
unchanged base workflow and package lock, six matching observed lane
toolchains and all twelve verified archives. Both run identities, PR
metadata and current main are rechecked after acquisition. A missing or
changed input, including a different toolchain in just one lane, returns
full-check. The candidate is diagnostic only: it grants neither skip nor
deployment authorization, and measured savings remain zero. Workflow or
other non-presentation source changes are not eligible. No new job or
workflow trigger is introduced; all full checks remain mandatory.

## Acceptance before any reduced main workflow

Record a real eligible pair while its squash is still current. Preserve the
PR synthetic merge object before merge, and record both run IDs, attempts,
archive digests, exact base/head/target/tree and measured wall and runner
seconds. The legacy schema-1 inspector is historical only; use the parallel
commands above for current CI.

A matching shadow pair is necessary evidence, not sufficient authorization.
In particular, matching toolchain fingerprints are observations after both
full runs. They cannot establish future runner, APT, browser, registry or
container inputs before a job executes. Do not equate an image label or a
lockfile with reproducible external dependencies. Keep independent main
source/contract/security checks and exact target deployment smoke.

Before proposing a reduced workflow, define the trusted verifier and
immutable inputs for each proposed omitted lane, bounded evidence age,
current-attempt and artifact retention checks, full-check fallback for
direct pushes, absent evidence, changed workflow/policy, noneligible diffs,
toolchain drift and concurrent updates. Prove these cases in neutral
fixtures and real shadow measurements. A failed verifier must never become
a successful aggregate check. Keep branch protection and production
authorization separate. No runtime or CI permission expansion is implied.

### Measured dependency-cache result

The #343 main run collected all 81 selected FFmpeg archives (66,379,938
bytes). The #344 PR run verified and restored all 81 in each of four media
lanes; APT reported zero archive bytes to download in those lanes.
Chromium system dependencies are a separate download path. This establishes
cache coverage, not an isolated wall-time saving; compare queue, setup,
test and runner time separately before another cache or shard change.

For a verified pair, the inspector reports each lane's observed equality
and differing fingerprint field names without exposing underlying values.
A difference in even one lane remains `full-check` for the whole pair.
This report is available only after identity, archive, source and final
freshness checks. The first real #345 pair verified all twelve archives:
five lanes matched, while the container lane's host package fingerprint
differed. No lane is authorized to skip based on this observation.

## PR source preflight (no reuse authority)

For ordinary Markdown-only additions or modifications, the operator may
verify full successful PR evidence against the current exact squash even
without a finished main CI run:

    python3 -B -m ops.ci_parallel_inspect --repo . --pr PR_NUMBER --pr-run PR_RUN_ID --source-preflight

The check binds all six lane artifacts, the precise PR association, squash
parent/tree, unchanged workflow and lockfile, and the current main. It
rejects deletions, mode changes, symlinks and non-Markdown paths, requires
the full PR attempt to finish before merge, and enforces a fixed 30-minute
age limit both before and after the final identity recheck. The result is
source provenance only; immutable runtime inputs remain unverified. It
cannot authorize skipping any CI lane or deploying. Old targets require
full-check, even if their historical receipt contents are still valid.

Automatic current-main source preflight (no manual PR/run IDs):

    python3 -B -m ops.ci_pr_discovery --repo . --auto-preflight

Discovery and independent source evidence must agree on exact squash, PR,
run and attempt. Candidate identity and evidence age are checked again after
verification. Failure means full-check. Success proves source and receipt
integrity, not immutable runtime inputs or authority to skip CI.

## Hosted shadow acceptance

The separate main-push-only CI shadow verifier from #350 uses only its
job-local read-only Actions token. The first actual hosted run 52303857920
verified six archives of PR run 52302689641 for exact squash
eed8ecacb64663a77d6a4d872370da39cbcc6003. It correctly reported
full-check for the code change. The independent main run 52303857975
passed all seven jobs. No lane was omitted.

For a real positive source-only trial, merge ordinary Markdown changes
with full CI and read the hosted verifier's result on that exact squash.
It must report parallel-auto-source-verified and six verified archives.
Full main CI still runs. Measure the hosted verifier wall time separately
from main CI. Do not treat this trial as immutable execution input proof.

### Remaining execution-input boundary

- Contracts: always run current public-source scan and vulnerability audit;
  an npm audit advisory database is mutable.
- Unit and browser: runner labels, installed package version lists and a
  browser executable digest alone do not describe the complete runtime.
  Require a reviewed, content-bound runtime with dependency bytes, test
  invocation, environment and network isolation verified before reuse.
- PostgreSQL: the fixture image is already pinned by digest, but the
  client runtime and host dependencies remain mutable. Keep the actual
  disposable database and independent restore checks.
- Container: the base image is pinned, but apt-get update and installation
  within the build are mutable. Keep container and unauthorized-access smoke.
- Checks: keep the current all-six gate until a separately reviewed reduced
  path verifies exactly which checks executed and which are proven reusable.

An immutable image digest is useful only if it binds the runtime actually
executed, not merely the base image. No registry publishing permission,
additional token or production access is implied. No blanket docs-only
skip or claimed runner-minute saving is permitted.
