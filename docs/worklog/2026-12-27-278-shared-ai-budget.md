# #278 — shared AI budget foundation

Date: 2026-12-27
Base: 773781719a6f60453e2f92f7f62d6fe181d3ed7e
Branch: feat/278-shared-ai-budget
Canonical issue: #278

## Before implementation

The currently live #222 Kael pilot uses one owner scope and exact approved version, with the #264 supervised WaveSpeed invoice protocol. The dedicated key invoice is key-wide, not workspace-wide. New users cannot each instantiate an independent billing baseline for the same key. Owner requests multi-user Tact/characters and Studio administration; this first source slice addresses the shared durable financial boundary, not a live permission expansion.

Read Private Universe AGENTS.md, current exact source for model gateway, supervised adapter, startup, private AI runtime/API, PG repository/transaction and AI budget schema. Related Velvet AGENTS/tool routing read; Velvet Archive-specific quality/worklog machinery does not govern this independent repo. #278 owns the full expansion and bounded delivery sequence. Preserve Kael, current schema and data. No production config/credential writes, no external inference or cost, no merge/deploy. No actual story data or account IDs in source.

Implement a shared-budget repository over the existing per-workspace tables, with a database-wide transaction lock for all normal budget mutations. Aggregate all registered personal journals, not just currently enabled users. Global cap, per-workspace cap and unresolved reservation check must be atomic; use read-committed write transactions and stable registry. Use existing scoped settlement/cache logic with no automatic retries or new ledger format. Separate global status used by supervised invoice verification from scoped user budget. Refuse unknown/invalid histories rather than silently excluding them. Old mode remains behaviorally compatible; later shared runtime rollout must exclude mixed old/new paid writers. Tests include concurrent independent transactions, retained spent/revoked scope, uncertainty, idempotency, invalid scope and no cross-user settlement. No claim that this alone implements the new UI/runtime or permits shared credentials.

## Implementation checkpoint

- Added shared server-only USD accounting across every registered personal ledger, with validated registry identities and bounded row counts. Global status retains spend of revoked users and reports unresolved holds.
- Existing scoped budget reservation now accepts an internal admission hook executed in the same transaction. Repository serializes normal AI budget mutations with a shared registry lock and global advisory transaction lock before taking the workspace lock. Shared mode checks the global cap and absence of outstanding reservations before inserting; existing local cap, exact terminal settlement, cache telemetry and idempotency remain intact.
- Shared-key activation must exclude mixed legacy/scoped and shared paid writers: legacy scoped admission retains its original local-only decision. This PR provides a server-side foundation, not a credential-sharing or permission-granting runtime. No schema or existing data changes.
- Added three focused shared-accounting tests plus disposable PostgreSQL integration test using independent pools and simultaneous cross-scope reservations, retained spend, scope mismatch, local/global limits and uncertainty blocking. New module included in syntax checks.
- Exact source checkout 1934161243c23be905f3dddb22c61d46678e44f0, locked npm dependencies: static checks and **25/25 focused tests PASS**, including existing supervised invoice and owner runtime regression. Isolated checkout, no production service/database use, no provider calls.
- Full hosted CI including disposable PostgreSQL18 integration remains required; no production activation or merge. Later slices must implement durable access/limit policy, shared runtime and consent, canonical publication, multi-user Tact/Studio and E2E before expanding access. Current owner-approved budget is not increased.


Current-main integration: merged 1078282 (#274 and #276 UI changes) into exact bc51d5b in isolated checkout; no conflicts or change to AI production contract. Focused existing and shared budget / supervised billing checks and public boundary PASS. Fresh exact-head hosted CI required; no runtime activation or paid requests.

## 2026-12-27 — source-only main synchronization

Merged current main `db25c60bbf7ec91019fa31f2ce319eacc54ca49c` into the existing feature branch, preserving existing changes. Local Node 22 static, public-boundary and staged diff checks PASS. Resolved package check list additively, retaining dossier translation checks and shared budget check; focused synthetic tests PASS. Hosted exact-head CI and separate owner merge approval required; no main merge, deploy, paid call or runtime change.

## 2026-12-27 — revalidation after #313

Integrated main `15ba772a1f0abaed6ba317ddac8a82ffd2099765` after the reviewed #313 squash merge; verified exact tree equality to its approved head. Clean merge, Node 22 static/public-boundary, focused synthetic shared-budget tests and staged diff checks PASS. No billing, provider, access or runtime change. New exact-head hosted CI required before separate owner approval.

## 2026-12-28 — current main reconciliation

Integrated exact main 76147f335bd3756e1f5cfa1cc7ae00ed556dd693 into exact feature c25db1e7c87cf3791854ec3e8b3ae7480439bfeb. The only conflict was the package.json static check command; resolved additively, retaining all main checks and the shared-budget check. Repository and PostgreSQL test fixture merged cleanly; final feature diff against main remains seven expected files. Isolated checkout: static checks and 33/33 focused tests PASS, including shared budget, existing gateway/supervised billing, optional AI startup and wallpaper regressions. Staged diff and public boundary checks PASS. Full hosted exact-head CI including real PostgreSQL remains required. Source branch synchronization only; no main merge, production mutation, provider request or wallet operation.

Follow-up in the same source-only reconciliation: main advanced to 2e5d887180d2d23d8e62df5cea10e0299d281200 (#327) while testing. Merged that exact commit cleanly, retaining its additive wallpaper compatibility changes; repeated static/public boundary and focused regression tests PASS. Full hosted exact-head CI and separate merge approval remain required.

## 2026-12-28 — resynchronization after CI/release work
Source-only #282 resynchronized non-force with exact main 5b4e83ad6504ff8e453bff976c617dbd12a5bee5. Preserve shared USD accounting, legacy Kael startup, independent PostgreSQL concurrency fixture, release schema/CI changes. No wallet/inference/grant activation or production change. Full exact-head hosted CI remains mandatory.
