# Dossier reading polish (#93)

Baseline: 7e3d0f613de92f6e9fb7d3813bd35c20dc1c0173. Branch: fix/93-dossier-reading.
Scope: readability and mobile touch/spacing only. Preserve all dossier fields, version selection, publication ACL, existing editorial layout and Silver Light background. Neutral fixtures only.
Acceptance: larger labels and prose, adequate touch controls, narrow viewport without overflow, unchanged author/reader/editor behavior.
Evidence: syntax, public boundary and diff checks PASS; focused Playwright dossier and Chronicle 2/2 PASS (320 and 393px, author and reader). Full hosted CI and native Telegram acceptance separate.
