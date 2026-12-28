# #326 — bounded hosted dependency downloads

Owner requested speeding up download variability without new runner infrastructure.
Observed actual #330 postmerge run 52275849215: 276s FFmpeg install, 77s Playwright install, 62s E2E; comparable #332 run 52275902610 14s/13s/64s. Current workflow uses four separate APT installs and two full Chromium downloads. Pinned Playwright 1.66.1 CLI supports --only-shell and install-deps --dry-run. Actual tests use default headless Chromium; no headed/channel launch. The existing browser measurement hashes full Chromium, not the tested shell.

Plan: keep existing Ubuntu runner family, official signed APT sources and fresh indexes; only cache package archives, validate restored bytes against current metadata before installation, bounded retries/timeouts, no trust in cache, no alternate mirrors, no new services or access. Download only headless shell, retain dependency checks and actual browser digest. Keep existing test commands, lanes, aggregate gate, no test skipping. Local synthetic tests, exact workflow parity, full hosted run plus subsequent cache-warm measurement required. Historical evidence remains diagnostic and no reuse or deploy authority is granted. Velvet quality catalogs are for the separate private repository; no unrelated scans/picks in public Velour.

Implementation: four media lanes refresh signed APT indexes and use a cache
key bound to the exact runner image and simulated dependency plan. Pinned
actions/cache v5.1.0 restore; only a successful main unit lane may save
verified .deb bytes. SHA256/size/package/version/architecture are checked
against fresh APT metadata before and after the cache copy. A stale or
missing archive is downloaded normally; no restored index or installed
binary is trusted. Bound APT network retries and command durations.
Playwright uses its lockfile version, dry-run dependency check, missing
system dependency installation, --only-shell and actual launch smoke.
Parallel provenance hashes the actual selected headless executable.
Keep v1 historical measurement separate. Multi-lane inspector supports
both reviewed job layouts and current-attempt-only receipts after rerun.
No old receipt can satisfy a missing current attempt; no skip authority.

Local 30/30 CI Python tests, Node wrappers 3/3, real installed headless
executable digest and launch smoke PASS, exact workflow test/permission/
concurrency/gate parity PASS. Hosted cold and warm cache timing still
required. Current main run 52281879248 attempt 1 cancelled during FFmpeg
installation (unit), checks failed as expected; full exact-head rerun
requested, no partial rerun or fabricated success. No production changes.

Cold hosted PR run 52285264125 attempt 1 all seven jobs success; all six
artifact archives independently verified on exact merge 6886030441cef4d796aba57077442efeea9b059b,
tree fdba095e984535d3a02c911189fdfc972661e602. Wall 215s. Same cache key
in all four media lanes; cold misses as expected (no PR cache writes).
APT refresh 4–5s, FFmpeg install 8/11/11/92s. Slow browser-extended
download 66.4 MB in 85s, other lanes download at normal speed.
Headless install with dependencies and smoke 12/13s; actual browser
suites, provenance receipts and final gate all successful. No claim
of warm-cache speedup yet. Prior main #339 attempt 2 verified all
seven jobs and six current-attempt receipts independently; #341
source-only squash 153d2db2324ba4163d61ab222799055ca25c96ae exact
tree verified. Refresh this PR on that base before acceptance.
