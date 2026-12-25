# Dossier source mobile polish — #166

Owner issue: #166. Baseline: 64b59448b052cba8cb1b3b2a4a55b20202938c75. Native mobile acceptance exposed full-height, left-aligned source dialogs under Telegram chrome, detached citation markers and a repetitive catalogue. Scope: source-specific dialog geometry and native safe areas, attached inline markers, catalogue grouped by exact URL, compact spacing and regression coverage. Keep the existing source schema, source IDs, ACL and author editor; no private content or runtime changes. Acceptance: focused browser test with synthetic records, narrow and desktop viewports and native safe-area simulation; syntax and public boundary checks. Real Telegram acceptance remains separate.

Implementation and checks: source dialog overrides photo-viewer defaults, respects native top/bottom/side insets and closes by button, Escape, backdrop or app back; adjacent references share a bounded inline word anchor. Exact URLs group catalogue entries without renumbering. Chromium focused browser tests 2/2 (including reader, 320×568, 393×852, 1024×768, 640×360 and synthetic Telegram insets), dossier API tests 2/2, syntax and diff checks passed. Actual story content remains runtime-only; native mobile acceptance and deployment pending.

Owner refinement: replace numeric markers in reading text with quiet underlined evidence links on the preceding word or short phrase. Keep existing [^N] storage, IDs and catalogue, preserve prose and punctuation, support multiple adjacent references in a single disclosure and direct HTTPS links. No changes to stored dossiers.

Linked prose refinement: native HTTPS anchors retain ordinary reading typography, punctuation, and existing stored references; adjacent references open one multi-source dialog. Focused Chromium 2/2 and dossier API 2/2 passed again; no stored dossier mutation.

Main synchronization: integrated f88a1edbc5138dc7b822ccf0d36772d71f0d695c; resolved conflicts in shared back navigation and stylesheet, preserving both Studio and source dialogs. Syntax PASS, Chromium dossier 2/2 PASS, Studio browser/API and dossier API 6/6 PASS. Prior hosted CI green on 030a669; updated head requires new hosted CI.

Second main synchronization: 5217d3a8df953c851f66249797f8e7620b7cd550 incorporates context compiler and model gateway. Clean automatic merge, syntax PASS, targeted dossier/Studio/compiler/gateway tests 19/19 PASS. Previous exact head a22360c hosted CI PASS; new head requires CI again. No production changes.

Third main synchronization: a21a770a7631661a14231b6db1bdead16e9a3354 adds operator-only joint schema upgrade. Clean merge, syntax PASS, targeted tests 18/18 PASS. Previous exact head 032fc24 hosted CI PASS. No live schema migration or feature activation.
