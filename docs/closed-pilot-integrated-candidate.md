# Integrated closed-pilot release candidate (#222)

This feature branch combines the exact source changes from #230–234 and #236–242, without changing main or merging any source PR. The merge commit preserves their histories:
- neutral smoke #230 d42e51c4eeecc6d22ea82332dce01de7b070266a
- pinned target / lore #231 702dd43a2f8343ed458a0b4d9ad8b6eb53f49393
- policy adapter #232 0bfd1c348d0bb2869b1d11ee4cfc59df693697dd
- reviewed input budget #233 06c3004153baa9958b429198adf87302750c0b2b
- local guard candidate #234 c3fef9e02dbfc6d6ed3c7ae6d0630a964d8031f1
- profile stack #242 512fd76a06a83df6d30e58f5c705436e46c1d252

Overlap resolution preserves owner-only exact target, explicit lore ACL and per-session profile grant revision. Tact shows provider-specific disclosure, including permitted lore, selected memories and profile/relationship fields. The combined PostgreSQL fixture sends synthetic content through the real HTTP and gateway contracts: approved lore plus explicitly shared profile fields; exclusion of closed/future lore and unshared fields; revocation, then memory without profile/lore. The gateway rechecks all selected context after the durable hold and before provider dispatch; profile grant completion CAS is atomic, memory and lore checks are not part of that CAS. A revocation racing with external dispatch cannot recall content already sent. No automatic replay or refund of dispatched calls.

The combined candidate requires its own CI and review. Prefer a single reviewed release merge preserving the source histories; do not merge both the aggregate and duplicate source stacks independently. Source issues remain open for live acceptance and operational gates. No real data, production mutation, or paid calls.

Remaining prerequisites: verified operator evidence and reviewed configuration for the combined code, actual local moderation service identity, resource/latency/quality testing and privacy/retention review, verified input budget and provider pricing, restorable backup and offline migrations, explicit spend and deployment authorization. Neutral paid smoke then private selected-character staged acceptance. No claim that a real moderator, verifier or model is active.
