# Archive entry and dossier editorial refinement

Owner issue #119; related #91, #93, #100 and merged #99/#101. Scope: archive entry and dossier presentation only. Preserve existing portrait assets, private story content, ACL, editor, theme preferences, routes and date semantics. No runtime change or deployment.

Plan: quieter art, consistent Russian entry labels, refined portrait grid and secondary creation, compact dossier typography and disclosure rows, sticky navigation aligned with the actual fullscreen scrollport. Verify synthetic author/reader mobile and native inset cases; hosted CI and native Telegram acceptance separate.

Implementation: archive-only palette, restrained artwork overlay, serif entry title, Russian labels, segmented workspace selection, quieter notification pills, secondary creation button; portrait and action hierarchy, reduced rules and consistent dossier type, compact languages and strengths/weaknesses, accessible chevrons with reduced-motion support. Fixed fullscreen sticky top specificity and tab-change scrolling relative to the actual scrollport. Updated synthetic author/reader and fullscreen browser regression assertions. No private content added.

Verification: source anchors checked during connector-based edits. Local browser tests have not run; hosted exact-head CI and actual Telegram mobile acceptance remain pending. No merge or deploy authorized in this task.
