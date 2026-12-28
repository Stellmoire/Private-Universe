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

    python3 -B -m ops.ci_shadow --repo . inspect --run RUN_ID --event pull_request

The inspector independently obtains run and attempt-specific job metadata,
the uniquely named receipt and its archive. It checks the archive digest,
the exact Git object, workflow and dependency fingerprints, and successful
steps. A missing artifact, unknown Git object, expired archive or changed
attempt requires full checks. Do not copy previous results into a new receipt.

## Measure a real PR/main pair

Choose an ordinary reviewed CSS/docs-only PR after observation is enabled on
main. Verify its terminal CI and exact tested tree; retain the tested merge
object. After the approved squash, fetch main, allow the full main CI to finish,
then inspect the push receipt and compare while that target is still current:

    python3 -B -m ops.ci_shadow --repo . inspect --run MAIN_RUN_ID --event push
    python3 -B -m ops.ci_shadow --repo . pair --pr PR_NUMBER --pr-run PR_RUN_ID --push-run MAIN_RUN_ID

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
runs. No reuse is authorized until a reviewed verifier supports this topology.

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
object before squash. The inspector does not establish independent PR
association for reuse, does not authorize merge/deploy, and rejects missing,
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

## Media archive cache: observed acceptance and operator checks

On 2026-12-28 the cold main run 52295330454 (#343) collected all 81
selected archives (66,379,938 bytes) and saved the verified v2 cache.
The subsequent PR run 52296567202 (#344) restored 81/81 verified
archives in each of unit, postgres, browser-core and browser-extended.
APT reported `Need to get 0 B/66.4 MB of archives` for FFmpeg in all
four jobs. Chromium system dependencies are separate; both browser
lanes still acquired 22.2 MB. These observations establish archive
coverage and avoided APT-origin downloads, not a net wall-time saving:
cold main was 126s, warm PR was 125s, and they tested different trees.
The cache itself also transfers bytes over the network.

For an ordinary run, inspect the four media job logs after completion.
Match the exact runner image and selected-plan key; check
`APT_VERIFIED_CACHE_RESTORED`, `EXPECTED` and actual archive download
bytes, not only the cache action's hit flag. On a new key, normal
signed acquisition is expected. On main, confirm the collection
count/bytes and successful save; partial or invalid data must not be
treated as a verified full cache. Do not remove signed index refresh
or package verification, force an old cache key, or skip a test to
improve timing. Compare wall and total runner seconds over multiple
ordinary runs before attributing a speedup.

Run both independent full CI observations for this documentation change;
the parallel pair comparator must either report a diagnostic candidate
with zero measured savings or fail closed. No result from this runbook
authorizes changing required checks.
