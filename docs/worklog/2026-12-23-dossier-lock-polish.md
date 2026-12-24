# Dossier and lock-screen hierarchy (#100)

Baseline: 60581824c51daeef23ba5028f2cffd5f736a67a9. Branch: fix/100-dossier-lock-polish. Owner issue #100; related #93, #8 and concurrent #99.

Scope: visual CSS and date capitalization only, preserve authorized media, data, editor, themes, wallpaper crop, navigation and hardware permissions. Dim shared decorative art on the dossier only; emphasize portrait and phone action; compact metadata and reading rhythm; smaller higher clock and translucent shortcuts. Native Telegram chrome remains host controlled. No real content in code or tests.

Acceptance: synthetic mobile 320/393px, four clock themes, readable date and touch targets, unchanged author/reader behavior, no overflow. Existing hosted CI remains mandatory. WSL isolated clone failed with no space left on device; no data deleted. Connector-based bounded patch; local browser evidence unavailable at preflight. Native Telegram and production acceptance separate.

Implementation: 33 guarded CSS replacements plus champagne shortcut exclusion, first-letter Russian date capitalization preserving the gunmetal numeric style, focused synthetic browser regression for all four themes at 320/393px and dossier hierarchy/touch targets. Changes restricted to public/style.css, public/app.js and test/browser.e2e.mjs. Existing #99 safe scroll work not overwritten. Readback and hosted CI required; no local runtime/browser PASS claimed.
