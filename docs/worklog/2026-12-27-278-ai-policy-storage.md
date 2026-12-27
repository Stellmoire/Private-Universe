# #278 — durable AI access and tariff policy

Date: 2026-12-27
Base: 10782823151b202e6d3276b1a897db3f50eb6e6b
Branch: feat/278-ai-policy-storage
Related: #278, #283, #282, #288

## Before implementation

Both existing foundation PRs #282 and #288 have successful exact-head hosted CI, are open, not merged; main has advanced. This independent source slice uses the current main. Owner requested future VL charging, explicit access, all approved characters and private user characters, Studio administration, existing Kael preserved. Read Private Universe AGENTS.md, exact source for PostgreSQL schema/runtime/repository/maintenance/native import, private AI preflight, historical migrations and disposable integration fixture. No modifications in Velvet wallet or production.

A canonical server-side policy journal will store bounded immutable snapshots, revision checked under the existing canonical write transaction. Separate user entitlements (free/paid, operator USD cap), explicit target grants (own personal only or explicit canonical approved-version binding), and per-model integer VL tariffs. No implicit foreign private character grants or automatic access for approved profiles. Empty policy denies all shared access. Every change invalidates prior policy revision; no delete or history reset. Canonical target scope explicitly typed, not an invented personal key; adapting #288's personal-key quote to public targets is a later integration. No runtime dispatch or HTTP/Studio API yet: authorization/target publication/current adult approval and consent must be enforced at the composition boundary in the later runtime. Repository is server-only and accepts trusted operator guard, not client roles. No price defaults, wallet mutation, budget increase or paid calls.

Integrate canonical-only additive storage into schema, backup/import, legacy-compatible inspection and explicit offline migration; old backups without journal restore empty (default deny). Validate bounded complete contiguous history on backup/restore; no silent truncation. Test immutable revisions, default deny, target/price/mode validation, CAS, authorization and disposable PostgreSQL preservation. Existing old binary cannot accept extra table, so deployment remains a separate schema-risk operation with rollback/restore gates. Source-only, no merge/deploy. #282 shared ledger lock and #288 durable quote consumption are later integration dependencies; no claim that this policy alone safely enables shared runtime.
