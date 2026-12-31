# #326 — bounded current-attempt recheck for prepared delivery

Base: ac7b5f842e5f293b490f89ec5ad7e8e2937e4e78; owner #326.
Before: an exact prepared image, verified CI proof, signed rehearsal and
approval passed independent describe. The fixed delivery entry failed during
the second full CI acquisition: server_host.py:556, artifact metadata read
in ci_parallel_inspect.acquire, CalledProcessError. Exact HTTP status
unknown. Prior intermittent timeout not conclusively attributed. Existing
live remained healthy with zero restarts.

Scope: keep the complete first exact-current proof acquisition, equality to
the protected request, image/source checks, protected proof reread and
current attempt/main recheck after image verification. Do not fetch all
immutable receipt archives a second time in the prepared-reuse branch.
Fail closed for changed current main, run/attempt, proof or config. Reuse
the existing verifier; no retry on unknown failures, no privilege changes,
new release controller, approval issuer, signature, rebuild, production
installation or activation. Existing activation rechecks are unchanged.
Tests: neutral staged request and real lock, exactly one full observation on
reuse, fail closed for second-gate CI/proof/main drift, no new build or
published request mutation. Source-only; independent CI and deployment
acceptance remain separate.

Validation: 205/205 focused Python tests passed on an exact archived base
with the two-file source/test patch. Includes 44 server-host tests, 4 CI
host tests, 2 candidate tests, 17 operator, 11 approval, 21 forward
recovery, 44 compatible release, 7 failed-target capture, 8 schema probe,
15 server release and 32 offsite tests. The prepared-reuse regression uses
a real disposable lock/config and mocked remote CI/source/image operations;
no live authentication or real deployment acceptance from those tests.
The first test invocation used invalid unittest package names (no tests
executed); corrected to discovery. Hosted CI and review remain required.

Follow-up before merge: combined #395/#396 neutral test run 146/146 passed
on the initial heads. The next controlled preparation after the failed
candidate will use the existing server-prepare-auto route; that branch
contained the same second full receipt acquisition after image build.
Extend the same bounded current-main/current-attempt/protected-proof
recheck to that branch, retaining the final ci_and_source, artifact and
preflight checks. No change to prior-journal requirements, explicit
supersession boundary, deployment authorization or live configuration.
Test one acquisition on new staging and reuse, and that stale CI during
explicit automatic preparation preserves the old request and staged evidence.
Follow-up validation: final 45/45 server-host tests PASS. Initial follow-up
test invocation exposed an existing mock expecting two full acquisitions;
updated it to model the current-attempt verifier and assert one full
acquisition. Prior 146/146 combined result applies to initial heads.
New hosted CI and combined validation are required for the revised head.
