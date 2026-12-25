# Device-specific lock layout — #182

Owner issue #182. Mobile native host should not simulate the OS home indicator. Retain tap/swipe unlock and library button; desktop popups have the same portrait frame as larger desktop windows. Scope is presentation only, no stored crop changes or runtime data in repository. Regression: desktop popup and mobile touch contexts, unlock, library and shortcut targets. GitHub CI and live acceptance separate; no live check yet.
