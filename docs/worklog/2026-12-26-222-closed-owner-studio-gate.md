# #222 · Personal Studio closed-owner gate

Date: 2026-12-26
Branch: fix/222-owner-personal-studio-boundary
Canonical owner: #222 (private owner-only character AI pilot)
Base: 19c74d8ee62e582538233d01dde4d1bb51b3f721

## Before implementation

The WaveSpeed GPT pilot schema and application image are deployed but inference remains OFF. Operator-only activation needs an explicitly reviewed and approved **personal** character definition; the production owner has an existing private character phone but no approved Studio snapshots. Enabling `VELOUR_STUDIO_MODE=personal` in the old application would incorrectly expose the Studio editor to public readers inside their own workspaces and allow canonical Studio routes in personal mode. The pilot must stay owner-only without changing canonical phones, coauthor permissions or reader access.

Change only the access boundary: a mode-exact, original authenticated-role check for personal Studio, reject personal non-character phone Studio routes, align dossier UI capability with exact authorization, and add synthetic regression tests. No source-specific names, phone/workspace IDs, real character text, API keys, runtime config, paid generation or media in the repository.

## Verification / release gates

- `node --test test/character-studio-api.test.mjs`: pending.
- Relevant hosted CI on exact PR head: pending.
- Separate merge/deployment approval and smoke for authenticated author/reader/canonical paths: pending.
- Owner must explicitly review and approve the actual character definition before generating a paid prompt. Model catalogue, pricing, retention, private operator evidence and conservative token bound remain independent gates. No default trusted verifier or general-purpose bypass.
- Existing production remains `096b4ba3` with AI OFF until those gates pass.

## Risk

Do not treat this targeted authorization fix as AI activation. Avoid opening a reader-facing AI setting, a canonical Studio write path, or a new provider endpoint. Recheck session role server-side after awaits. CI is not live acceptance.
