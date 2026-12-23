# PostgreSQL migration — Tact (#102)

Baseline f927cc2c1aac84a3b931f94c112a6f7f15dfdd67, stacked on #108.
Port messenger operations to native PostgreSQL using existing scoped transactions.
Preserve direct chat uniqueness, participant and reader ACL, dated cursor, replies,
edits, reactions, preferences, viewed state and private non-canon contacts.
Acceptance: synthetic PostgreSQL 18.7 concurrent direct creation, membership/ACL,
pagination and dated reads, private scope, actual HTTP routes; general regression.
No production switch, no changes to Diamond, Telegram or private runtime data.

## Evidence
- Native Tact repository added to PostgreSQL adapter, with scoped transactions,
  direct-chat uniqueness, participant ACL, dated cursor, replies, edits, reactions,
  preferences, viewed state and private non-canon contacts.
- Disposable PostgreSQL 18.7 integration: 6/6 PASS, including concurrent creation,
  cross-participant denial, private workspace isolation, pagination and HTTP
  author/reader checks.
- No production switch; Still, chronicle, relay, physical media cleanup and
  backup/restore remain acceptance gates.
