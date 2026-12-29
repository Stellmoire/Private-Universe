# #326 — verify PR source before repeated main tests

Base 5d367657d90e6c7b5c79c2d5f2bd8f56658b3f3f. #347 was merged
concurrently; its exact tested tree 989b490ef685ffb8e1f31debe698ccc19d96479c
was independently verified and equals the squash tree. Local work was
retargeted only after this zero-diff check. First real #345 pair had 14
successful jobs, 12 valid archives, five matching lane observations and
container/packages drift. Post-run observations alone cannot authorize
reuse. Bounded slice: factor existing exact merged PR/source association,
prove current main squash from fresh successful full PR evidence without
requiring a main CI run, restrict initial preflight to regular Markdown
additions/modifications, enforce completion-before-merge and bounded age.
No new workflow, permission, runner, deployment, or skip authorization.
Regression: exact proof, stale/future evidence, direct/unknown merge,
scope and mode changes, missing evidence, current-main/attempt drift.

Validation: Python CI 41/41 PASS, Node wrapper and syntax PASS, full unit
317 PASS / 2 conditional SKIP / 0 FAIL, public boundary 540 files PASS.
Actual #345 current-main check correctly rejects the now-historical target.
Explicit historical replay against its old exact squash (not live acceptance)
verified all six PR archives and returned source-verified with both
authorization flags false, immutable runtime inputs unverified and savings zero.
