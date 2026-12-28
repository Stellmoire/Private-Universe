# #326 — cache verified Chromium system package downloads

Base eed8ecacb64663a77d6a4d872370da39cbcc6003. Separate local slice
while the eligible Markdown-only #351 is under test; do not advance
main ahead of its hosted acceptance. Actual #350 extended browser lane
downloaded 22.2 MB of Ubuntu system dependencies in 3m41s at 100 kB/s.
Chromium itself downloaded normally. Existing FFmpeg cache restored
all 66.4 MB, but cannot cover these later Playwright dependencies.

Reuse exact signed APT selected archive hashes and size validation for
the missing packages reported by the lockfile-pinned Playwright dry run.
Separate cache key/plan; unrecognized output falls back to original
installation. Only main may collect/save verified downloads; PRs can
restore verified bytes, never save. Retain the original Playwright
install-deps invocation, browser launch and full browser suites; no
cached executable, installed filesystem, indices, secrets, or skipped
tests. Add compatible receipt validation for the new cache steps.

Validation: 58/58 Python CI tests, Node download/parallel wrappers, public
boundary and whitespace PASS. Fixtures reject malformed package reports,
warning fallback, empty collection plan, missing browser cache restore
and skipped browser tests. Main-only verified archive collection, no
change to actual Chromium install or browser suites. Hosted cache coverage
and warm-hit timing are not yet proven.
