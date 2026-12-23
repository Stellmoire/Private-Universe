# Archive startup, artwork and native back

Owner #96; follow-up to #119/#120, #54 and #99. Baseline production and merged PR #120: d219751c37dfe630d4eb6466a1cbb1d100ed16bd; branch from current main. Owner screenshots show excessively dim dossier artwork and duplicate back in expanded Telegram.

Plan: restore artwork visibility without changing private assets, honor supported native back in both expanded/fullscreen mode and request fullscreen after authorized startup. Give active dossier portrait reserved media priority; permit bounded visible portrait concurrency on ordinary networks and defer speculative wallpaper and decorative video behind foreground portraits. Keep full-quality variants and existing authorized in-memory cache boundaries. Add synthetic regression evidence; no runtime configuration or media content changes.

Implementation: restored a more visible asymmetric archive overlay, hid the duplicate in-app back whenever the native Telegram BackButton is supported, and request fullscreen after initial authorized rendering. Added a third normal appearance slot on ordinary networks (two retained on constrained connections), reserved selected-media capacity and deferred speculative wallpaper downloads until active requests settle. Decorative video now waits for pending current-screen portraits; still poster remains available. Added synthetic regression coverage for three stalled portraits, selected-dossier priority, expanded native navigation, and motion/prefetch ordering. No original media, ACL, storage or runtime data changed.

Verification: source anchors checked during connector edits. Hosted CI and real Telegram visual/latency acceptance remain pending; no measured production speedup claimed.
