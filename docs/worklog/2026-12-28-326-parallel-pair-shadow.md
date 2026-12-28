# #326 — parallel PR/main shadow pair

Base de80fd2aacb90a1f9785e880988c410c4f394936. Owner scope: reduce duplicate CI only after verified provenance. Main #343 run 52295330454 independently verified all seven jobs and six archives, wall 126s, runner 395s; cache collected all 81 selected archives (66379938 bytes), saved v2 key. Warm restore still pending. No new runner, permission, workflow or deployment change.

Bounded slice: extend existing read-only parallel inspector with PR/main pair
measurement. Verify exact same-repository merged PR association and squash
parents, current main, unchanged workflow/lock and all six lane toolchains,
attempt freshness, restricted initial CSS/docs paths. Fail closed on missing
or changed evidence. Keep skip/deploy authorization false and actual savings
zero. Neutral regression fixtures and hosted full CI required; no policy
rollout or production action in this PR.

Local Node 22.22.1: syntax PASS, unit suite 317 PASS / 2 conditional SKIP /
0 FAIL, parallel Node wrapper PASS. All 35 Python CI tests PASS including
five new pair tests (exact identity, absent/ambiguous association, stale
target, lane toolchain drift, rerun and main movement). Existing
dependencies used via unchanged-lock local installation; hosted CI required.
Main v2 cache API confirms compressed size 66328682 bytes. No observed
warm cache restoration yet.

Real #343 run API has empty pull_requests after squash; exact commit-associated
PR API independently identifies #343. Added strict unique lookup for empty
run list only, binding exact head/ref/base/target and repository IDs;
conflicting or ambiguous metadata holds, recheck association after acquisition.
Final Python CI 36/36 PASS including the new fallback regression.
