# #326 — protected exact release approval

Reuse the existing compatible host adapter, transaction lock, durable
journal and rollback, rather than a second deployment system. Add a
read-only binding description and a local protected approval-file mode.
Exact live/target, old container, candidate image, CI run/attestation,
plan/artifact and complete configuration are bound; canonical UTC lifetime
at most one hour, unique nonce consumed in PREPARED before external mutation.
Re-read exact approval and evidence immediately before switch; rollback if
it changes/expires. Reuse after rollback rejected. No automatic approval
creation, permission expansion, network trigger, production install or
migration writes. Legacy explicit exact-target route stays separate;
recent-capture and schema migration routes are not wired by this PR.

Local protected approval tests 5/5, compatible transaction/adapter tests
25/25, offsite recovery tests 24/24 PASS, including negative expiry,
configuration drift, replay and before-switch revalidation. Public
boundary and full unit suite required before push; hosted CI required.
