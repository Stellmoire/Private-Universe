# #326 — Retire accepted queued server request before UI delivery

Baseline: `4a44d0de7dbd25e982e195d519a7a6d51cbe80f8`; owner #326, recovery #263.

## Before implementation

Goal: the existing exact queued server request must not block a subsequent UI-only candidate once that server transaction is accepted. Under the existing release lock, require the original queued scope, accepted journal, protected successor receipt and local queue receipt using `accepted_queued_request`; archive the exact protected request bytes before retiring the completed scope. Keep the same accepted artifact and CI identity; do not inherit prior recovery policy, approval, or rehearsal into the next release. Recheck protected inputs before publication; no change for pending or ambiguous requests. No application/schema/host changes or new permissions. Test pending rejection, exact retirement, repeat poll and evidence drift, and retain existing server route tests. Source-based review only; independent Velvet quality ledgers do not attest this separate repository. Actual live acceptance, current independent epoch proof, and timer installation remain separate.
