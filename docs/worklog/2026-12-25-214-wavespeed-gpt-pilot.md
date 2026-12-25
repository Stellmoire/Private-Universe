# WaveSpeed GPT pilot — #214
Date: 2026-12-25
Baseline: 47dd5c03f7a05e4ecef6a86221dce29023e3c187
Branch: feat/214-wavespeed-gpt-pilot
Depends #210/#211.
Before implementation: owner selected GPT on existing WaveSpeed provider. Pin documented model and origin, bounded complete JSON, total completion limit, verify token usage, conservative tariff estimate, explicit transport in reviewed runtime fingerprint, synthetic tests. No new provider account, real key, paid generation, production mutation or deployment. Decisions: non-streaming buffered response because gateway already buffers, context <=32768, completion <=1024, conservative minimum reserve tariff 0.30/1 USD/M (not actual price or proven invoice cap). Actual model availability, cap/usage semantics, privacy, policy and tokenizer require independent acceptance. Previous runtime CI passed before synchronization; exact-head hosted CI required. Official public docs used, no Postman team/Orbit lookup or authenticated model catalog performed. No live acceptance.

2026-12-25: exact-head CI passed before main advanced. Replayed bounded diff over dossier reading release 3261ee597f286ce3c4375e292f124dfac7140d2d; preserve existing dossier changes. Repeat exact-head CI required.

2026-12-25: CI 51831661897 failed the disposable PG budget reconciliation at the existing offline connection guard after pool.end(); prior tests passed. Added a bounded test-only backend-exit check; no production guard changes or backend termination. Sync with merged Tact 36f1caa6a2fb88958924bbf710c4034038aff421, preserve browser test script. New exact-head CI required.
