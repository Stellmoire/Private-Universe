# Dialogue Engine — #183
Date: 2026-12-25
Baseline: 269664fbc69edfec6e2d4788a67918c4475df561
Branch: feat/183-dialogue-engine
Depends #177/#178, #180/#181.
Before implementation: private version-pinned session and atomic turn lifecycle orchestration; default off; synthetic tests of admission, concurrent requests, deduplication, output rejection, deletion and lost acknowledgement. No schema, provider, HTTP, UI, canon, memory writes or production changes. Risk: atomic repository and policy injection contracts must be fulfilled by a future production adapter; no durable persistence or external cancellation claimed. Exact-head hosted CI required.

2026-12-25: synchronized with current main 0d8857e74d7b10887527a8cd1892ad9471adb80f (combined personal-ledger/character release migration and dossier polish). Kept current main package scripts; previous exact-head CI 51810658429 passed. New exact-head CI required.
