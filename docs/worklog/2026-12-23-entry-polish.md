# Entry and personal workspace polish (#91)

Baseline: 50a298b83e16adf33e57bacf7eea8aa55b1bc0d4. Branch: fix/91-entry-polish.
Owner request: polish the two entry screens while retaining Silver Light and character portraits.
Scope: client rendering and styling only; retain native details/forms, phone data, server authorization, update counts and workspace isolation. No production changes.
Acceptance: distinct heading, visually explicit update count, accessible create cards, coherent empty state and privacy note; existing author/reader and personal workspace flows; mobile overflow checks.
Evidence: npm run check PASS; public boundary PASS; npm test 93/93; full Playwright suite 26/26; git diff --check PASS. Mobile 320px empty state, keyboard activation, both creation flows and reader isolation exercised. Portrait count retains value and palette; notification glyph and title verified. Native Telegram live appearance and deployment remain separate.
