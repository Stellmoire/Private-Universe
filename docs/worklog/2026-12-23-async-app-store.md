# PostgreSQL migration — asynchronous HTTP repository boundary (#102)

Baseline: 818b992928345cdd45d6b9fb99cdbca18eee8cf4, stacked on #105.
Branch fix/102-async-app-store.

## Scope before implementation
- Make HTTP API await repository operations (including sessions, personal scope, social API, media authorization and remote receipts), preserving SQLite compatibility and exact response shape.
- Keep production entrypoint and SQLite backend unchanged. Do not select incomplete PostgreSQL implementation or replace the Telegram relay.
- Test against the existing full synthetic HTTP/browser suites and a promise-returning SQLite fixture, including revocation and media ACL after asynchronous operations.
- Subsequent slice: implement PostgreSQL repositories and transaction semantics, parity and cutover. No production or Diamond writes.

## Implementation and evidence
- HTTP routes await session, canonical/personal, media, messaging, dossier, gallery and social repository operations; SQLite remains supported. Synthetic API fixture defaults to asynchronous calls, with explicit synchronous comparison.
- Canonical identity checked after asynchronous metadata reads, JSON decoding and immediately before specified mutation paths. Media routes recheck reference and session after I/O; local originals are verified against expected hash/size. Added four delayed-read access regression tests. This is not a substitute for transaction-local ACL enforcement in the PostgreSQL backend.
- Local tests: 109 PASS / 0 fail / 1 PostgreSQL fixture skip for both synchronous and asynchronous API fixture modes. Browser: 31/31 PASS. Syntax PASS. No production changes. PostgreSQL repository SQL, transactional ACL and concurrency, relay migration, private backup and live cutover remain.
