# #326 — exact forward recovery transaction

Base: d80a595bafe689186d292e785f5cc0a40fdeff9b (stacked on #389).
Owner issue: #326. Branch: ops/326-forward-recovery-transaction.

## Before changes
Forward-only health HOLD protects the retained old image and stopped target. Historical signed backup predates the failed target start and is not proof of current data. Implement a bounded internal transaction with two stages: fresh target-bound capture and explicitly approved exact-target resume. Reuse the release lock, native evidence, signed offsite verifier, approval receipt, existing smoke and containment contracts. Preserve original journal and block ordinary releases until separate protected reconciliation. No live adapter dispatch or permission changes.
Acceptance: positive and negative neutral tests for stale or wrong proof, config/schema/data drift, concurrent operation, approval replay, interrupted start, failed smoke, and durable original journal preservation. Actual snapshot helper capability and protected host integration remain separate.
