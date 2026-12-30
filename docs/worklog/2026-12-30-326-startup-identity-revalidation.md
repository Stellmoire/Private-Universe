# #326 — bounded startup relay identity revalidation

Base: ac7b5f842e5f293b490f89ec5ad7e8e2937e4e78; owner #326.
Before: exact candidate passed dependency preflight but failed startup on
RELAY_REJECTED (HTTP 409); actual compatible rollback restored the prior
healthy application. Later direct relay-upstream checks passed all three
identity/permission methods. Historical underlying rejection is unknown.

Scope: startup-only opt-in revalidation of the same authenticated identity
route, shared by application and existing dependency preflight. At most two
attempts, each limited to min(configured timeout, 12 seconds), separated by
one second. Retry only ambiguous legacy relay rejection, busy and known
transport categories. No cached success, alternate identity, relay or cloud
fallback, change to authorization, media writes or generic HTTP errors.
A persistent 409 (including concealed permission failures) remains fatal.
Malformed or mismatched identities and explicit unauthorized fail immediately.
No retry of topics, originals or reads. Existing default single identity
check is retained for other callers. No production modification; new runtime
requires exact artifact, independent rehearsal and separate approval.
Tests: generated real loopback relay with transient/persistent upstream
failure; negative identity and request counts; isolated image tests and
operator preflight checks. #395 remains a separate source-only correction.

Validation: 11/11 Storage Relay tests passed on the exact prepared image
with patched module/test bind-mounted read-only in a networkless disposable
container; actual loopback 409 recovery, repeated rejection, wrong identity,
unauthorized and malformed results, and actual aborted HTTP identity fetch.
44/44 server-host tests passed before the additional preflight assertion;
5/5 CandidateRelayPreflight tests passed after that assertion. The relay
service authorization/journal code is unchanged. No real Telegram or data
access in these tests; no newly built image or full application startup
verified. Live original application observed healthy, zero restarts after
rollback. Hosted CI, new immutable artifact, independent rehearsal and
separate live acceptance are still required.
