# PostgreSQL migration — Still and Chronicle (#102)

Baseline 35df5d1dc4fb42bd2145f4c3d26a7fef7e4a07fc, stacked on #109.
Port Still profiles, follows, posts, interactions and Chronicle with shared
visibility predicate and transaction-scoped reads. Preserve public API shape,
case-insensitive handles, dated counts, album ACL, missing-media behavior and
personal workspace isolation. Verify synthetic PostgreSQL 18.7 and HTTP routes,
including existing SQLite regression. No production or Diamond changes.

## Evidence
- Implemented native Still and Chronicle repositories, shared SQL visibility
  predicate, case-insensitive handle comparison and ordering, per-workspace
  transactions, dated interactions, explicit response columns and grouped calendar.
- PostgreSQL 18.7 disposable integration 7/7 PASS, including concurrent handle
  conflict, follows, gallery ownership/ACL, dated likes/comments, invalidated
  media, pagination, personal isolation and actual authenticated HTTP routes.
- General server suite 109 PASS, 0 fail, 1 separate integration skip; syntax,
  public boundary and diff checks PASS. Native integration was run separately.
- No production switch; Telegram storage worker, physical orphan reconciliation,
  complete backup/restore and end-to-end runtime/cutover acceptance remain.
