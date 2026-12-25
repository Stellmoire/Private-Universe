# Quiet dossier evidence and native lock controls — #166 / #146

Owner issues: #166 (source presentation), #146 (native mobile acceptance). Baseline 65633707c10a64b3f1711ae2546b7afae00ebd16. Owner screenshot review requested compact material groups, quiet inline references, explicit but unobtrusive author-supplied uncertainty, compact source dialog and no redundant mobile unlock label or simulated indicator. Preserve accepted backgrounds, published fields, reference IDs, safe URLs, access controls, desktop unlock affordance, hardware shortcuts and actual swipe. No data migration or inference of provenance. Generic fixtures only.

Implementation: compact collapsed catalogue with nested collapsed topic disclosures per repeated URL; small explicitly authored uncertainty label; source dialog with single accessible close control, lighter link styling, no inherited text shadow; mobile tap on existing lock glyph plus existing swipe, desktop remains unchanged. Browser tests cover collapsed nested notes, qualifier display, safe URL and dialog focus/size, mobile swipe and fallback tap, desktop keyboard. GitHub-hosted CI required; local and physical Telegram acceptance not yet performed (remote workstation quota exhausted).

Owner follow-up: replace the standalone qualifier caption with an inline dotted-underlined disclosure on the actual value. Reuse the compact accessible source dialog for explicit fan speculation; no external link or invented evidence. If an authored qualifier accompanies existing inline citations, preserve those citations and expose the qualifier separately. Browser regression verifies the displayed value, dialog, absence of external source and focus restoration.

Synced main c8939ae4076f08089c4edecdc33279cce3e30488 (AI budget ledger); no overlapping changed files. Exact-head hosted CI required after sync.

Hosted browser CI on cd89a1f8 failed the upper safe-region clock assertion. The mobile accessible 44px unlock target had increased the lock glyph's layout height. Restore the original glyph wrapper and overlay a transparent 44px native button so the clock geometry is unchanged; retain existing responsive and clock regressions without weakening assertions.

Synced main a45de786383beb2f99f2a0817036f3c8ee4e66e3 (Character Lab). Verified exact UX patch against previous base, then applied every hunk uniquely to new main; retained Character Lab implementation. Hosted CI required on new head.
