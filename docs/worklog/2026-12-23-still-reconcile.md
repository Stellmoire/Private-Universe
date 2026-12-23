# Reconcile Still (#72 / #73)
Baseline e6b85071b41e71b5461f0c96502bc9e717e522f4. Reapply feature 75bd460 without overwriting existing entry, dossier, launcher, gallery, storage or navigation changes. Retain all current tests, keep personal DB separation and canonical-only outbox. Still profiles and publications in any personal workspace use only that workspace's store and media; no canon transfer. Feed uses bounded screen variants with lazy async image loading; video download deferred to playback. Story-date, post/media ownership and ACL remain server checked. No real content or production changes.
Evidence on Node 22: syntax/public boundary/diff checks PASS; server 96/96 and browser 29/29 PASS. Synthetic test confirms private directory isolation and decoded bounded screen image in the feed. Old locator adjusted for current portrait badge. No live acceptance.

Merged current main a6f3d2d (#77). Combined Node 22 server 97/97, browser 30/30, syntax/public boundary/diff checks PASS. Both feature regressions retained.

Reconciled concurrent #98 (aba5c23): retained both Still and mobile gallery CSS, full current-main regression suite passed.
