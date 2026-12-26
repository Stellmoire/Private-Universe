# Historical archive prototype (#277)

## Before work
- Goal: isolated responsive prototype of an era-appropriate character space, without changing the existing phone app.
- Scope: standalone HTML outside the served public directory, synthetic fixtures, no API or network calls.
- Acceptance: open/close folio, navigate correspondence, diary, album, documents and address book, keyboard and mobile layout, reduced motion.
- Safety: no actual story content, identities, media, access changes, migration, production mutation or deployment. Integration and live acceptance are separate.
- Owner issue: #277. Branch: `feature/277-historical-archive-preview`.

## Validation
- Standalone prototype and Playwright regression added; existing browser suite includes the isolated test. No production application code touched.
- Local Chrome on a separate temporary profile: initial 320px overflow reproduced and fixed in `347e4e73`; independent CDP smoke then passed at 320×640, 390×844, 768×1024, 1440×900. All six sections, entries, back/close, Enter/Escape and focus restoration verified; no horizontal overflow, page exceptions or external page requests. The first CDP keyboard attempt lacked Enter text/focus emulation; corrected the test harness before the successful run.
- Source-only, neutral examples and CSS illustrations; no actual media or private data. GitHub-hosted CI and owner review remain separate from this local smoke. No deploy/live acceptance.
