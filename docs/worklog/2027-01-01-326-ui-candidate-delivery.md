# #326 — Automatic compatible UI candidate preparation

Baseline: `20d07cf47b2d4ad3855b2229de8378d1a8c9a064`; owner #326, recovery #263.

## Before implementation

Goal: after canonical current-main CI, automatically stage an immutable UI-only candidate using the existing compatible image builder, not the server runtime builder or a new release engine. Use the existing fixed compatible request and shared release lock, exact CI attempt proof, no host endpoints or provider-specific configuration. Allow only the newly reviewed exact systemd files in the compatible source diff. Preserve existing source/build/ACL/recovery/approval boundaries. Do not select or activate a fast policy automatically. A pre-existing different compatible request remains HOLD until separately reconciled; do not overwrite or auto-delete it. Server→UI→server successor integration, recovery epoch proof and fast activation remain separate acceptance work.

Acceptance: exact UI scope and unchanged backend/build, verified CI proof bound into compatible request, stage once/reuse exact request without rebuild, reject mismatched or outstanding requests and changed CI, no approval creation, no app stop, no migration, no release authorization. Local targeted tests and hosted CI. No production changes. Quality review is limited to exact source and tests; separate Velvet quality ledgers do not attest this independent repository.
