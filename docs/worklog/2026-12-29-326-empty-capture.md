# #326 — interrupted empty capture reconciliation

## Scope and preflight
Base d554b892. The first format-3 postrelease capture revealed an old local
helper format-2 check; it left incomplete native evidence with no matching
relay. A subsequent interrupted capture left a QUIESCED journal with no
native or sealed data while the same container resumed. No backup proof
may be claimed for either attempt. Existing historical replacement
reconciliation is deliberately not applicable.

## Bounded source change
A separately approved root-only same-container empty reconciliation
preserves the original journal and writes an exact separate marker under
the release lock. Requires unchanged live identity/config, clean stop
and observed resume, empty inventory, no named worker, repeated
preflight. The marker is not a backup, restore or deployment receipt.
Other incomplete states remain HOLD. Format3 local helper re-pin is a
separate protected host operation; no production paths or data here.

## Acceptance
Neutral positive and negative tests; existing offsite/release suite;
exact hosted CI. No source merge, root install, quiescence, migration or
deployment authorization from this change. A new complete capture and
independent signed restore remain required.

The hosted offsite Node test wrapper invokes the new Python suite. Recheck
stable resume fields rather than mutable health logs and check worker
absence again immediately before marker commit. Negative fixtures include
busy lock, changing identity/runtime, late worker, partial data and tamper.
