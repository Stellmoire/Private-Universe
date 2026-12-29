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

## Expanded local preview
- Expanded the standalone archive to 19 sections, preserving the folio/desk concept; Tact, Still, Frames and Echo have distinct historical analogues. Added demo story date navigation, available-entry counts, read state, photo reverse, gazette reactions, task completion, local theme controls and original synthesized demo melody. All state is temporary and no live authentication/data/permission enforcement is implied.
- Local Chrome CDP smoke on exact expanded prototype `80843e81`: 320×640, 390×844, 768×1024, 1440×900 PASS; 19 sections, entries, focus/back, no horizontal overflow, page exceptions or external page requests. Date filtering, task completion, reactions and card reverse asserted. Local file SHA-256 `65c623b173bcd0272c239c50e76bb605a67b5dba253e401a4056810d64a8e7b5`. Separate Echo sound smoke could not start its isolated Chrome debugger; audio playback not independently accepted. Updated preview opened in a new Chrome window. No production changes.

## Current-main review — 2026-12-29
Sync exact main 86cbd32beafdca3314096b8ed082f50e7b49a200 into #279 head 8113ecfbbd34cf2760e9af05911f121af007dc26. Resolve sole package.json conflict by retaining all current split browser lanes and adding the standalone test to browser-extended. Preserve runtime/public assets, server, dependency lock, CI workflows and recovery operator unchanged. Correct stale six-section description: 19 sections already implemented.
Fresh Chromium screenshots and geometry at 320×640, 390×844, 768×1024, 1440×900 exposed clipped long titles, illustration/text overlap, dark text on dark cards in light theme, and off-screen restored focus. Fix wrapping, tablet grid, illustration clearance, light-theme contrast and scroll/focus restoration; preserve period visual identity. Add pressed states and stable focus for local task/reaction/flip/theme controls. Fence async demo audio start and stop on exit/hidden document; no external audio, data, network or production routes. Extend neutral Playwright coverage and run current exact-head hosted CI. Prototype remains unserved, synthetic and temporary; owner visual approval and real authenticated integration separate.
- Current local verification: Chromium before/after screenshots inspected on mobile and desktop, fresh geometry at all four sizes shows zero clipped titles and visible returned focus. Playwright standalone suite 2/2 PASS, including all 19 sections at four viewports, date boundaries, local controls, both themes, zero network/page errors and actual Web Audio progress/stop (not a subjective listening test). Syntax, public boundary (616 tracked files) and staged diff PASS. Exact current runtime/server/public/ops/lock/workflow unchanged. Full hosted CI still required; no deploy.
