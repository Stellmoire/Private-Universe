# #358 — Consolidated design review / first bounded implementation

Owner request: consolidate the private mobile review (69 supplied screenshots, including repeated states) and implement the agreed design polish. Baseline f2888c68892dee4ccadecc3126d33729156b1de0; existing #358 and previous worklogs are authoritative. No private screenshots, fictional content, real media, credentials or runtime configuration are committed.

## Plan / acceptance map

1. Shared design system: typography, spacing, focus, buttons, dialogs, loading and error states; native safe areas, scroll, keyboard.
2. Directory and personal space: portrait cards, badges, info targets, workspace transitions, monograms and common creator surface; retain independent scopes.
3. Dossier: action hierarchy, story-version picker, publication status, stable reading navigation, fact grid, accordion typography, relationships, biography and activity; preserve texts and ACL. Optional biography illustration/timeline, grouped relationships and new avatar sources require bounded follow-up after model review.
4. Lock/home: wallpaper contrast, paired switch, date/widget composition, dock, transitions; no duplicate OS controls.
5. Hardware: theme-aware compact control layout, privacy explanation, truthful state, explicit opt-in and cleanup; preview only.
6. Calendar: shared date/time selection, actual dates and event indicators, activity filters and truthful empty states. Appearance date is independent of content visibility.
7. Mail/news/address book: distinct native-feeling readers and author editors, shared validation and ACL; no invented records or real messaging.
8. Settings: dedicated surfaces, real theme previews, visual clock/widget controls, compact sound controls, home editor, app ordering, materials, wallpaper pairs, crop and avatar; reuse persisted model, avoid duplicated editors.
9. Tact: list, archive, contacts, contextual actions, compact composer and author date/participant selection, preserve independent AI/manual contexts and current data model.
10. Cross-theme and cross-device checks: all five distinct visual identities, especially gallery layout; permission boundaries, lazy media and existing Telegram storage. No new paid calls, migration, production mutation or merge/deploy in this first slice.

First slice: Android bottom inset fallback on scrolling handset screens and chat height; visual clock and widget size selection with native radio semantics; compact sound and home editor rows. Test with neutral browser fixtures; exact-head hosted CI and physical Telegram acceptance remain separate.

## Implemented
- Scrollable handset routes now reserve the existing combined Android/native bottom inset with breathing room; the chat viewport uses the same inset. Archive and desktop geometry remain independently governed.
- Clock and widget-size settings use labeled, keyboard-operable native radio cards with visual previews instead of OS select popups. Existing per-device preference keys and theme-dependent defaults retained; failed persistence restores the selection.
- Sound toggles align to the trailing edge; volume shows the current percentage. Home ordering rows display actual theme-specific app icons, tighter spacing and retained accessible arrows.
- Updated neutral regression fixtures to exercise the radio controls and Android zero-inset fallback, including chat composition across all five themes.

## Observed verification
Node 22.22.1; offline lockfile installation succeeded. npm run check PASS; public boundary PASS before staging; git diff --check PASS. Focused Chromium browser tests: sound and local preferences / launcher editor 3/3; responsive six-device matrix 6/6 (plus parent test); five-theme Tact and Frames regression 1/1 with composer bottom bound. This is synthetic browser evidence, not physical Telegram acceptance. No actual screenshots, records, credentials, data/schema/ACL changes or deploy. Remaining: other native selectors and date-time inputs, full visual editor, the rest of the consolidated review; exact-head hosted CI and owner acceptance.

## Second slice — themed choice and story-date controls
Plan: replace remaining handset settings/home choices and manual Tact sender with a shared accessible native-dialog surface; keep underlying values, allowed options, form checks and current persistence contracts. Add calendar/date-time picker to appearance settings and Tact; preserve date-only versus date-time and explicit draft confirmation. Back, Escape, route changes and suspension cancel without applying. RU/EN and actual browser interaction regressions; no API/schema/ACL changes.

Implemented: reusable themed modal selection for home editor app additions, columns, icon/widget positioning, opacity and widget fit; paired wallpaper heart style and crop set/mode; manual Tact sender. Shared themed calendar with month navigation, direct year and ISO date input, optional HH:MM and explicit apply/clear for appearance date and manual Tact. Native controls remain internal value/validation adapters. Modal Back/Escape, navigation and suspension discard uncommitted changes. Required date cannot be bypassed. Existing API, persistence and ACL unchanged. Remaining native controls in dossier, Still, text apps, gallery and AI-specific surfaces are outside this slice.

Observed Node 22.22.1 / Chromium verification: final focused browser settings and launcher 4/4; extended settings/calendar and paired wallpaper RU/EN 3/3; English native/browser locale flow 1/1; complete messenger 6/6. Includes invalid leap day/time, modal cancellation, clearing and selecting calendar day, required-date form submission and five-theme Tact/Frames. Additional earlier mobile gallery 1/1. npm run check and public boundary PASS before staging; git diff --check PASS. Physical Telegram acceptance and exact-head hosted CI remain pending. No merge/deploy or live records.
