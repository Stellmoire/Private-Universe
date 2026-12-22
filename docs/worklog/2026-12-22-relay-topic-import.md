# Initial relay topic import — #16

Plan: import existing confirmed device bindings into the separate trusted relay journal before first activation, without copying creative content, credentials, or the archive DB.

Actual: offline-only importer validates SQLite integrity, exact bot/forum identity, existing phones, confirmed unique non-General thread IDs and private filesystem paths. It refuses unresolved/orphan topics, mismatched destinations and any nonempty media receipt journal. Import is transactional and identical reruns do not duplicate or overwrite topics. Source opened read-only; no network or Telegram methods. The operator must supply a verified private snapshot while both mirror and relay are inactive.

Evidence: regression tests cover first import/repeat, source identity, uncertain/orphan topics, nonempty receipts and target conflicts. Exact-head test and CI outcomes are recorded on the PR. Live import, protected independent journal backup, separate staging identity and real round-trip acceptance remain operator gates.
