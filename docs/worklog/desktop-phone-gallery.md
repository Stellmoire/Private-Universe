# Desktop phone gallery
Owner issue #162. Branch ui/desktop-phone-gallery.
The gallery now uses three columns from 900px and four from 1200px.
The entry overlay fades toward both edges. Source artwork is external.
Chromium synthetic fixture passed at 390, 899, 900, 1199, 1200 and 1920px
(columns and no horizontal overflow). Entry art unit test passed.
Live visual acceptance pending.

Aligned the masthead with the picker, styled the role label and selected
workspace, and added portrait focus and hover treatments. No private assets.
Chromium passed all four entry-art browser tests with synthetic data,
including column counts at 320, 393, 844, 1024 and 1440px.

## 2026-12-25 — main synchronization
Reconciled the existing PR #163 / issue #162 with main a45de786383beb2f99f2a0817036f3c8ee4e66e3 in an isolated checkout. Preserved main's newer handset, safe-area, dossier and Studio styles and centered/in-bounds geometry assertions. Kept the current main tablet breakpoint (768px) rather than reintroducing a two-column tablet regression; three columns at 768–1199px and four from 1200px. Verified 11 viewport sizes, including 767/768 and 1199/1200 boundaries. Corrected the synthetic expectation for square viewports to match CSS portrait orientation. First browser run: 3/4 (square-orientation timeout); after correction 4/4 entry-art browser tests PASS. Cross-device Chromium: all six device cases PASS. Node syntax, public-boundary check and diff check PASS. No private artwork mounted, live acceptance or deployment performed. Fresh exact-head hosted CI required after branch update.

## 2026-12-25 — subsequent main synchronization
PR #205 landed after the prior branch CI (51823672079 SUCCESS). Reconciled against main 2e71f5bc49fd4fe60d95be1b522c0ed1550fc273 without conflicts, preserving the new dossier evidence and native unlock changes. Repeated syntax, public-boundary and entry-art browser checks (4/4 PASS), plus all six Chromium cross-device cases PASS. No runtime changes; fresh exact-head hosted CI required.

## 2026-12-25 — dossier typography synchronization
Prior exact-head CI 51826128902 passed. Updated against main b8a7acc0da441c3f674581f3c64cdbc1c63d1a80 after the OpenRouter and dossier typography merges. Merge was conflict-free; syntax, public-boundary (300 tracked files), entry-art 4/4 and all six cross-device Chromium scenarios PASS. No deployment. New exact-head hosted CI required.

## 2026-12-25 — current strict main protection
Prior exact-head CI 51830553779 SUCCESS. Synchronized with main 3261ee597f286ce3c4375e292f124dfac7140d2d after #211/#216, without conflicts. Syntax, public-boundary (305 tracked files), entry-art 4/4 and six cross-device Chromium cases PASS. Main requires up-to-date `checks`, including admins; repository auto-merge is disabled. Preserve all protection settings and wait for exact-head checks before attempting merge. No production changes.

## 2026-12-25 — Tact and cache delivery synchronization
Prior exact-head CI 51831851494 SUCCESS. Reconciled current main 3e5c77d5486406a3a1ebc94c953c87cd0a56bcd4 after #209/#215/#220. Resolved one additive CSS conflict by retaining all new private Tact AI styles and the gallery breakpoint rules. Syntax, public-boundary (317 tracked files), entry-art 4/4, private-AI Tact browser scenario and all six cross-device Chromium cases PASS. No runtime changes.

Preflight against the separately open #202 exact head 79d16c6: isolated temporary integration worktree reproduced one overlapping entry gradient hunk. Keep #202's motion/data-saver-aware gradient and preserve #162's gallery typography and responsive geometry; no other conflicts. Combined synthetic entry-art/Tact/cache tests 8/8 PASS and all six cross-device Chromium cases PASS. This is compatibility evidence only: do not merge an unmerged PR into this branch; synchronize with its actual main squash if #202 lands first.

## 2026-12-25 — final artwork integration
Previous exact-head CI 51834391763 SUCCESS. Updated against main 7943ba4bc510a51a82cdef2e80dc4f7305f43a50 after #221 and #202. Resolved the predicted entry-art gradient overlap by retaining the merged #202 gradient and motion/data-saver contract, preserving all gallery geometry and typography. Syntax, public boundary (323 tracked files), combined entry-art/Tact/cache tests 8/8 and six cross-device Chromium cases PASS. No deployment or private-art live acceptance.

## 2026-12-26 — owner-directed gallery order and info alignment
Plan: support an optional private canonical gallery ordering, retain the authorized list and personal workspace ordering, and align the dossier glyph with the name overlay. Use neutral fixtures only; runtime values and live deployment remain separate.
Implementation: optional private runtime ID ranking (canonical only), stable fallback for unlisted phones, shared 60px name/action footer with independent 48px hit target. Names wrap to two lines; unusually long names retain full accessible text and title. Synthetic fixtures only. Local WSL: syntax, public boundary (325 files), unit/API ordering 2/2, entry-art Chromium 4/4 (11 viewport geometries), cross-device Chromium 6/6 and diff checks PASS. Actual order values must be configured privately as a separate operational step; no production mutation, merge or deployment. Fresh exact-head hosted CI and native Telegram verification remain required.

## 2026-12-26 — merge readiness synchronization
Integrated main bba818ed2e528d2e1978161b7cf805b8bd73c847, resolving five overlapping files while retaining the current main interlocutor, media limits, runtime and mobile artwork changes. The diff relative to main remains limited to the intended gallery scope. Local WSL syntax, public boundary (404 files), ordering/coauthor/public-reader tests 6/6, entry-art Chromium 4/4 (11 viewports), cross-device Chromium 6/6 and staged diff checks PASS. Exact-head hosted CI remains required before source-only merge; deployment and private configuration remain separate.
