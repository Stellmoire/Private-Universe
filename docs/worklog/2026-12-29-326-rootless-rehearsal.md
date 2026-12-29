# #326 — rootless exact-image recovery rehearsal

## Before work

Owner #326, exact base 81f7dd6b0d2448dd817e114d7250f066ebb62c97. The independent source-native rehearsal and the separate disposable exact-image inventory/catalog check succeeded. Combined image/database evidence is still absent. The existing worker assumes the host UID/GID equals image node UID/GID. Rootless Docker maps node to a subordinate UID/GID, while the independent handoff and source map must remain host-verified.

Scope: separate host validation and disposable namespace execution, carry exact immutable input identities across the boundary, revalidate the original handoff and protected inputs outside the namespace, preserve exact image checks, isolated PG and worker lifecycle. Never grant a host Docker socket, reinterpret namespace root as host-root metadata trust, expose original private directories to mapped workers, change installed services, sign acceptance, or perform production mutation. Use neutral fixtures only in source and CI.

Acceptance: existing conventional path unchanged, mapping/input drift rejection, staged copy ownership/private boundaries and exact evidence tests, unsigned-only outcome; actual reviewed rootless integration and separately governed activation remain required.

## Source implementation and local verification

Factored host validation and isolated execution without changing the conventional CLI trust route. Added a distinct rootless adapter: exact protected operator revision and archive digests, host-side preparation/revalidation, detached native and public tools/code copy, mapping and mount checks, private image store, mapped node worker, unchanged image/PG/ACL exercise and unsigned-only receipt. Existing Docker worker inspection now also checks the requested memory/CPU caps. No live installation or new permissions.

Local WSL: new neutral boundary tests 10/10 PASS; combined compatible/release Python wrappers 9/9 PASS; public boundary 608 files PASS; diff check PASS after correcting trailing blank lines. Actual rootless combined neutral fixture and independent restored-data acceptance remain pending; these unit tests do not establish host compatibility, signed approval or deployment authorization.

## Neutral mapped-worker HOLD and diagnostic hardening

Initial exact-image neutral attempt: protected host preparation, private namespace, mapped disposable ownership, rootless daemon startup/import and immutable identities passed far enough to dispatch the mapped worker; worker returned HOLD before creating the rehearsal workspace. Daemon shut down cleanly, no host socket or active attempt scope remained; the original neutral handoff and failed disposable stage are retained. The generic error suppressed the failing guard. Added bounded code-location/exception-type diagnostics (no exception text or arguments), and a mapped read-only preflight of the staged binding, native inventory, workspace and PG/Node tool versions before daemon start. Conventional execution uses the same workspace validation. Local 12/12 boundary tests and 9/9 combined wrapper groups PASS; exact mapped cause and complete integration are still pending. No operational data, service changes, signing or deployment.

## Neutral preflight binding fix

The second neutral attempt stopped before starting Docker, with the new diagnostic pointing at the detached bundle-name guard. The retained binding recorded the last Python module name instead of the native bundle basename: a local variable was shadowed during code staging. Corrected the distinct names and added a full neutral stage/binding round-trip regression with actual private native bytes, relay digest, copied archives, tool tree and multiple Python modules. Failed stages remain retained; no host or production mutation. Local 13/13 boundary tests and 9/9 wrapper groups PASS; rootless integration still required.

## Neutral exact-image worker environment correction

Third neutral attempt passed mapped inputs/tools, exact-image validation and PostgreSQL startup, then failed at the first import container entrypoint. Retained private neutral log confirms runc could not resolve node in PATH. Both immutable image archives declare /usr/local/bin in PATH; the existing shared worker injected the host /usr/bin:/bin path. Keep host process environment separate and pass only the fixed disposable connection and exercise inputs, preserving the image's own PATH. Reject arbitrary extra keys and connection overrides. Existing resource, mount, ownership and cleanup checks unchanged. Local 19/19 shared rehearsal tests, 13/13 rootless tests, 9/9 wrapper groups and public boundary PASS. Prior attempt retained HOLD, daemon stopped and no production mutation; complete neutral integration still pending.
