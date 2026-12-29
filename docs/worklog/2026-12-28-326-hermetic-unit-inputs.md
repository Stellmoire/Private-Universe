# #326 — first immutable unit execution input contract

Base 0ced97e8e442802dc95639009d33060610f4430f. #352 merged;
main run 52306365293 all 7 jobs and six archives verified.
Chromium system cache collected all 12 selected archives (22,175,518
bytes); warm-hit acceptance still pending. The positive hosted source
proof #351 did not authorize reuse of any mutable runtime lane.

Move seven dependency-free test files (43 top-level tests at baseline)
into the already approved digest-pinned Node base image, offline and
read-only, with explicit platform, entrypoint, test list and execution
environment. All remaining unit files still execute on the original
hosted runtime. Local npm test remains unchanged. Record the exact
immutable runtime and source input descriptor only after successful
execution; bind it to the unit receipt and independently validate it.
No test omission, no new permissions, registry publishing or production
access. This is the first bounded execution-input proof needed for
a governed reuse decision; kernel/runner compatibility and actual
hosted evidence remain necessary for any omission.

Local acceptance: actual digest-pinned Node v22.22.1 container, network
none, readonly source Git blobs: 43/43 tests PASS, no skip/fail/cancel,
test body 414 ms, entire local probe 4.81s. Remaining ordinary unit
partition 276 tests: 274 PASS, two existing conditional SKIP, zero
failures (10.78s). Combined 317 PASS, two conditional SKIP: no test
removed. Python CI 64/64, Node parallel wrapper, public boundary
552 files and whitespace PASS. The isolated subset itself is very
short; do not claim latency savings or activate reuse solely to omit
these tests. Hosted execution and independent schema-3 receipt
acceptance are still required before deciding whether to expand the
immutable-input contract to material-cost lanes.
