# Dossier type hierarchy

Owner #93, follow-up to merged #120 and #121. Base e25ba6d3a43d447e1bd1c6052835e662551879cc. Owner mobile acceptance screenshot shows labels and values visually merging. Scope: dossier reading typography only, no backdrop, navigation logic, cache, story data, ACL or runtime changes.

Plan: 12px muted metadata labels, 16px medium short values, distinct 13px section headings, deliberate long-field typography and stronger active tab, slightly larger row gaps, retain 44px targets, readable prose and compact language rows. Test computed hierarchy and narrow layout at 320/393px with neutral fixtures. No production deploy authorized in this turn.

Implementation: 12px muted metadata labels versus brighter 16px medium values, 13px section headings, stronger active tab and lighter inactive tabs, distinct version metadata, medium language names, readable normal-weight prose and slightly larger grid row gaps. Updated browser assertions at 320/393px for size, color, weight and 44px touch targets; retained existing overflow, disclosure and ACL tests. Background artwork, media cache and all data untouched. Verification: source anchors checked via GitHub; hosted CI and native Telegram visual acceptance pending.
