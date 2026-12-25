# Device-specific lock layout — #182

Owner issue #182. Mobile native host should not simulate the OS home indicator. Retain tap/swipe unlock and library button; desktop popups have the same portrait frame as larger desktop windows. Scope is presentation only, no stored crop changes or runtime data in repository. Regression: desktop popup and mobile touch contexts, unlock, library and shortcut targets. GitHub CI and live acceptance separate; no live check yet.


Synced main f88a1edb after concurrent character studio merge; reapplied only the three host classification lines and CSS block, preserved studio code. Responsive test unchanged from original branch. Exact-head CI to be re-run; no live claim.

Synced main 946dcd83 after context compiler merge; no overlapping paths. Prior head CI passed; protected merge rejected pending current base checks.

Synced main 5217d3a8 after model gateway merge; no overlapping paths. Required checks pending on new head.

Synced main 0d8857e7 after ledger recovery and dossier polish; preserved current app and CSS and reapplied only host and responsive layout changes. Prior head CI passed. Current head CI required.

Synced main 0caf4c55 after Dialogue Engine merge; no overlapping paths. Prior head CI passed. Current head CI required.

Synced main addc84ee after Dialogue Storage merge; no overlapping paths. Prior head CI passed. Current head CI required.
