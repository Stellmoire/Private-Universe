# #222: supervised Luna invoice pilot

Date: 2026-12-26
Branch: feat/222-supervised-luna-invoice
Canonical owner: #222
Base: b85d7fc857503ada4cd2625a9cfb07b414734969

## Before implementation

Owner explicitly approved the alternative supervised, owner-only Luna pilot without provider support, USD 0.09 internal lifetime limit, one in-flight request, invoice reconciliation before the next request, no generation retry, and residual external billing risk. Preserve the existing strict tokenizer path and exact pinned character ACL. Add a distinct fingerprint-bound schema-3 supervised accounting option, estimated full local reservation (not a proven upstream token bound), bounded UTF-8 envelope, and real provider invoice checking before accepting any response. The existing PostgreSQL ledger already blocks outstanding/uncertain reservations; reuse it without schema changes. The dedicated key UUID, activation billing window and reviewed baseline charge total are private configuration; never put real values in source.

Provider source: https://wavespeed.ai/docs/check-billings documents dedicated access-key UUID filter, LLM request IDs, six-decimal USD prices, token counts, pagination, and delayed visibility. Account-wide or model-only aggregation is insufficient. Require matching dedicated key, exact response/request identity and token counts, and a single new debit in a complete bounded readback; reject unrelated debits, refunds, malformed pages, stale/changed baseline, missing charge, excessive charge. Fail closed if exact response ID correlation is not supported in live provider evidence; never infer identity from token counts alone. Billing reads may be boundedly repeated; generation never retried. The internal estimate is not an external hard cap. No actual provider calls or private data in tests.

Read Private Universe AGENTS.md, owner #222, prior direct operator/assembly worklogs, current runtime, adapter, gateway, PG budget ledger and tests, official WaveSpeed billing docs. Velvet routing and AGENTS read for related-project context; Velvet-specific worklog/quality catalogs do not govern this independent repo. No production config, credential, service or DB mutation in source PR; actual operator bootstrap, real provider identity correlation, current offsite checkpoint and live approval remain separate. Verify focused synthetic tests, static checks and exact-head hosted CI; do not claim live acceptance.

