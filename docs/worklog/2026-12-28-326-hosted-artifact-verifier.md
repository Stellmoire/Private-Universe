# #326 — hosted read-only shadow verifier

Base dbbabfac6ca3881211e6f843454cd91cf8e4a9c7, #349 merged, main
52301531802 successful. Owner explicitly approved actions:read solely
for a separate verifier job, no writes, secrets or production access.
See #326 comment 8151331038. All existing mandatory checks stay intact.

Use a separate push-main-only diagnostic workflow, reviewed source from
the exact push, pinned checkout, built-in ephemeral token with job-local
contents:read/actions:read. Verify actual six previous PR archives, exact
current source and freshness in automatic preflight. Fetch only the
validated same-repo PR merge ref, never execute its contents; missing
objects fail closed. Report source proof only, never skip authorization.
No new trigger for full PR CI, no changes to required checks. Tests:
neutral fixture, malformed/missing identities, access to prior archives,
exact hosted permissions and no production writes. Immutable execution
input verification and controlled reduced-CI acceptance remain separate.

GitHub deletes the merged PR's synthetic ref. Exact SHA fetch from the
fixed public remote works after squash. Fetch only after archive digest
and receipt identity checks, validate expected parents/tree, do not
checkout the fetched commit. Clean-clone local operator replay using
existing authorized gh (not the hosted token): absent synthetic object
recovered, six real #349 archives verified, full-check for code changes,
all authorization flags false. Wall 59.16s. Python CI 54/54, Node wrapper,
public boundary 547 files PASS. Hosted token verification still pending.
