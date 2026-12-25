# Memory Storage — #191
Date: 2026-12-25
Baseline: 6cf277d7a71a46094e3a8b4b41a6bdd90513060f
Branch: feat/191-memory-storage
Depends #188/#189 and #186/#187.
Before implementation: private session memory, consent and source verification, CAS, atomic deletion, offline upgrade, native import and restore validation. No HTTP, public access, paid calls, production mutation or automatic extraction. Acceptance: disposable PG consent, conflict, source persistence, retrieval, revocation, deletion, migration and restore parity; exact-head CI. Decision: revocation clears derived state; source transcript remains until separately deleted. Backup retention and in-flight cancellation are not solved. Local full checkout not established. No live acceptance.

2026-12-25: sync with current parent ce0af4c7611295ae73788010b25b11f0d625e23f; preserve #184 lock screen and responsive tests. Earlier CI passed; rerun exact-head CI.
