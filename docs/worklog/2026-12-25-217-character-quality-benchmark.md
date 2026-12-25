# Character quality benchmark — #217
Date: 2026-12-25
Baseline: d79ca559ac484a8f2c95c628c5d1759778434a6d
Branch: feat/217-character-quality-benchmark
Refs #197/#198, #210/#211, #214/#215 and #218/#220.
Before implementation: reproducible offline synthetic Russian corpus, three distinct adult personas and 24 cases, long history and memory/lore access checks, manifest hashes, human review weights and hard gates, no provider calls. Acceptance: deterministic contexts, byte budget, role/voice differences, contiguous history and confirmed memory, denial of restricted/future lore, rubric for later blinded comparison. Decision: static 100-exchange transcript fixture, not a claim of 100 real responses; no paid runner. Exact-head hosted CI required. Cache module can alter compiler version/hash; regenerate manifest on the actual tested release. No local full checkout, live acceptance or production mutations.

2026-12-25: sync with merged cache/compiler v2 3e5c77d5486406a3a1ebc94c953c87cd0a56bcd4; no overlapping files. Regenerate fixture hashes under compiler v2; exact-head CI required.
