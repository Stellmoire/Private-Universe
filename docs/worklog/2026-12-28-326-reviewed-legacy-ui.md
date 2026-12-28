# #326 — protected reviewed UI release for legacy runtime

## Before work
Baseline operator bf17846681d3947a656bbd545a81446f41b90fa4. Owner explicitly requests separate UI release #371 preserving CI, backup, ACL, rollback; no migration, extra builds or permission expansion. Implement in the existing protected operator: exact reviewed PR head/base/merge tree and CI, current main UI blobs and CI, identical full backend/build, actual immutable UI overlay; distinct legacy structural/runtime proof, not a forged versioned no-op. No arbitrary ref or command, no legacy confirmation fallback. Reuse existing locked cutover, one-use approval, fresh quiesced independently restored backup while no trusted storage epoch exists, recheck, smoke and code-only rollback. No production operation in this source PR; actual protected operator review and live acceptance separately required. Full migration release remains governed independently.

## Evidence and lineage
Existing and new neutral transaction/approval/schema/provenance tests pass (13 wrapper tests).
Fixed legacy probe executed on disposable PostgreSQL 18: baseline and expanded layouts accepted,
new AI layout, active competing connection and structural drift rejected. Full synthetic suite
40 passed, one existing optional case skipped; initial run had only an overstrict test assertion
on Node experimental SQLite warning, corrected in test invocation; rerun PASS. No real data.
Retain exact review candidate ancestry in the proposed source-only branch using an explicit
tree-preserving merge, and require ancestry in the protected plan. A future normal main
release must not be stranded on an unrelated history. The main integration must preserve
this ancestry (merge commit, not squash/rebase). Production remains unchanged.
The recovery source map, actual independent backup proof, installed reviewed operator,
short-lived exact approval and real client acceptance still need operational verification.
CI-2 read-only observation: actual live base recovery source is registered; UI target is
not yet registered and its Git object is absent in that approved checkout. Ordinary
recovery source equivalence must be prepared and accepted before switching. No protected
source-map mutation or live recovery operation was performed.
