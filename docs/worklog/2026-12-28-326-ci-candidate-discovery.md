# #326 — discover the exact current main PR and CI candidate

Base 5d367657d90e6c7b5c79c2d5f2bd8f56658b3f3f. #347 merged with
all seven jobs and six archives independently verified. Separate
worktree feat/326-pr-source-preflight implements the fresh source proof;
do not modify or duplicate it. This slice discovers exact PR/run identities
from the current main squash without caller-supplied run IDs. Require a
unique same-repository merged PR and one current successful run of the
known workflow; ambiguity, direct pushes, changed main, or inconsistent
metadata hold. Discovery does not verify artifacts or authorize skipping,
deployment, or immutable runtime inputs. No workflow/permission changes.

Validation: 42/42 Python CI tests, Node parallel wrapper, public boundary
542 files and whitespace PASS. Real current #347 target uniquely discovered
PR 347 / run 52298898309 / attempt 1 with all authorization flags false.
First live invocation returned conservative full-check; subsequent direct
and CLI invocations succeeded, so transient metadata/API mismatch remains
a safe fallback. The full hosted suite is required; this helper does not
replace the independent preflight or any test.

## Integrated preflight

After #348 exact protected squash faea2b3e46cadeaeafec910ee7ddc3d7442d1a03,
combine discovery and independent source verification in the same #349
branch. Auto mode binds candidate target, PR/run/attempt, rechecks discovery
after proof, and fails closed if any identity changes. All authorization
flags remain false until immutable lane inputs are independently proven.
No workflow or permission changes in this slice.
