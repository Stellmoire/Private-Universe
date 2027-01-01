# #326 — Automatic compatible UI candidate preparation

Baseline: `20d07cf47b2d4ad3855b2229de8378d1a8c9a064`; owner #326, recovery #263.

## Before implementation

Goal: after canonical current-main CI, automatically stage an immutable UI-only candidate using the existing compatible image builder, not the server runtime builder or a new release engine. Use the existing fixed compatible request and shared release lock, exact CI attempt proof, no host endpoints or provider-specific configuration. Allow only the newly reviewed exact systemd files in the compatible source diff. Preserve existing source/build/ACL/recovery/approval boundaries. Do not select or activate a fast policy automatically. A pre-existing different compatible request remains HOLD until separately reconciled; do not overwrite or auto-delete it. Server→UI→server successor integration, recovery epoch proof and fast activation remain separate acceptance work.

Acceptance: exact UI scope and unchanged backend/build, verified CI proof bound into compatible request, stage once/reuse exact request without rebuild, reject mismatched or outstanding requests and changed CI, no approval creation, no app stop, no migration, no release authorization. Local targeted tests and hosted CI. No production changes. Quality review is limited to exact source and tests; separate Velvet quality ledgers do not attest this independent repository.

## Implementation and evidence

The existing server delivery classifier now stages a UI-only candidate through the compatible builder under the already-held lock. It writes the canonical CI receipt and proof to immutable per-target evidence paths, uses the fixed compatible request, returns `UI_POLICY_REVIEW_REQUIRED`, and reuses an identical prepared request. CI attempt and live/target binding are rechecked through the existing verifier. No automatic policy selection, approval, activation, schema mutation or fallback. Existing different request or queued server scope requires reconciliation. Reviewed unit paths are exact allowlist entries, not a broad ops-prefix bypass.

Isolated checkout at `24a9477d669debecd5a474e2330c26cc74063739`: `python3 -B -m unittest discover -s test -p 'test_server_host.py'` 52/52 PASS; `python3 -B -m unittest discover -s test -p 'test_compatible*.py'` 48/48 PASS. These are source/unit tests, not live exact-image acceptance. No production changes. Full hosted CI, installed operator, existing compatible request reconciliation, cross-route successor support, and actual fast recovery epoch acceptance remain outstanding.

## Follow-up before acceptance: successive UI requests

A completed compatible request must not block the next UI/server candidate; an outstanding request must not be silently replaced. Scope: retain an explicitly reviewed recent policy for the identical staged request; allow retirement only when exact artifact/live/target/image match one protected accepted compatible journal with a consumed approval; archive the normalized protected request by its digest before replacing it. Require the current compatible accepted artifact and existing successor receipt when continuing from a UI runtime rather than the prior accepted server request. No approval issuance, automatic policy selection, switch, source label rewriting, or recovery proof inheritance. Add focused regression evidence; a legacy request without an exact approved journal stays HOLD. This extends the same PR, not another service or state database.
