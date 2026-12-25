# Memory Engine — #188
Date: 2026-12-25
Baseline: 09ff89fc95722358acc15385f4a2eca70ba39196
Branch: feat/188-memory-engine
Depends #177/#178, #183/#185, #186/#187.
Before implementation: explicit confirmed source-bound private memory, opt-in and character category gates, revision-checked forget/clear, deterministic bounded retrieval and optional compiler/dialogue integration. No database changes, inference, paid calls, UI, canon writes or automatic extraction. Acceptance: synthetic consent/source/workspace/version/deletion/byte-cap tests and pre-dispatch revocation test; exact-head hosted CI. Decisions: session/version scope, exact user quotes, lexical search without embeddings, 128 records / 64 KiB / eight selected. Durable CAS, deletion/retention, active cancellation and policy review are future prerequisites. No live acceptance.

2026-12-25: synchronized with current Dialogue Storage 8087152f436abbd2891b4100fda3a0604280bcb4; prior CI 51810577710 passed, combined exact-head CI required.

2026-12-25: sync with current main be6ef265f751ec9b3567e6bf8edd2eac7a84ac74; preserve #184 lock screen and responsive tests. Previous exact-head CI 51813290263 passed; rerun combined CI.
