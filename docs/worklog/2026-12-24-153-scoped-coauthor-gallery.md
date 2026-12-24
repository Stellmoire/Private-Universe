# #153 — Phone-scoped coauthor, first delivery slice

Baseline: 38e5607254b8c3dea95f7f9d90e7674b01acc353. Owner: #153.

## Before changes
Grant a verified Telegram identity editor access only to explicitly configured canonical phone IDs. First slice: gallery, album/media, appearance, dossier and text apps; no global role promotion, no personal-space crossover. Shared conversation and social writes stay reader-only until independently scoped. Public phone publication/promotion is separate; existing canonical phones need no migration. No real identities or story data in source. Runtime grants are operator-managed configuration, default deny; restart to revoke configuration. Tests must cover guessed IDs, cross-phone transfers, duplicate disclosure, media and session revocation. No production changes in this branch.

## Implemented and checked
Explicit runtime grant map and route allowlist; per-phone gallery/appearance/dossier/text app edit capability without global role change; album transfer constrained to the same phone; duplicate metadata and counts scoped to that phone. Existing public reader and personal paths remain unchanged. Added signed API fixture tests, browser isolation test, native PostgreSQL disposable fixture coverage, operator runbook and default-empty env example.

Local Node 24.24.0: syntax and public boundary checks PASS; 14 targeted API/duplicate/text tests PASS. Full earlier run: 131 PASS, 1 video test failed because FFmpeg is unavailable, 2 disposable PostgreSQL tests skipped. Browser test could not launch because libatk-1.0.so.0 is missing. No Docker socket here; canonical GitHub-hosted CI must verify pinned Node 22, PostgreSQL, video and browser. No prod deployment, grant or publication performed. Shared conversations/social changes and personal-to-canon promotion remain separate work.

## Second slice
Scoped Tact existing thread access, preferences, own message edits/replies/reactions; deny other sender or reaction identities, and creation of new shared threads. Still profile, own posts and interactions use the granted actor; per-row author visibility only for own posts. Foreign avatar references retain reader ACL. Chronicle and activity scoped; UI limits message actions/sender selectors and refreshes grants when resuming. Added API and native PostgreSQL tests for denied cross-actor writes, private post reads and revocation. Initial PR #154 CI passed for 68bdc991a4426256550f36683b45fb86eea35e67; second slice requires new exact-head CI. No production changes.
