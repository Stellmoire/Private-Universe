# #358 — Handset review follow-up

Baseline: 247c0cb29d4e1e489549ad13f0d799eff9833715 (main, verified via GitHub).
Owner request: polish the UI following a private mobile recording. Keep the existing five phone identities, wallpaper and gallery compositions, archive aesthetic, ACL, API and data schema. No private media or screenshots in this public repository.
Plan: remove redundant archive branding inside handset apps without removing fallback or native Back; replace Still's OS selector with a searchable accessible authorized profile directory, handle no own profile without requesting a nonexistent profile feed; refine empty states, settings spacing, dossier readability, calendar and destructive photo-menu grouping. Preserve semantics and native/desktop navigation. Reproduce the Still missing-profile 404 with synthetic data (the recording's exact endpoint is not available). Focused browser regressions, syntax/public boundary and exact-head CI before delivery. No production mutation or privilege change; separate live acceptance.

Implemented:
- Removed redundant archive title/role only inside handset settings, Still, text apps, library and home editor. Native Back and browser fallback retained; Telegram top safe area verified.
- Still: in-theme accessible searchable directory, explicit active tabs, missing own profile state and no nonexistent feed request. Existing authorization and profile/publication operations unchanged.
- Mail/news/contacts have app-specific empty states; filtered empty results distinguish search/filter from a genuinely empty app.
- Adjusted dossier prose readability, settings spacing and calendar current-day treatment; Back closes Still directory/calendar picker. Text-app filters retain existing navigation behavior.
- Frames viewer separates the destructive action from zoom and other actions; existing confirmation and media ACL unchanged. All five gallery layouts retained.

Evidence: public boundary PASS (604 tracked files before staging); app syntax and git diff --check PASS. Direct synthetic missing-profile API request reproduced the intentional 404; regression verifies client does not make that request. The recorded toast had no network trace, so its exact endpoint cannot be confirmed. Initial targeted run surfaced a stale header assertion and changed text-filter Back behavior; corrected both. Final targeted Chromium run 9/9 PASS (mobile safe area/theme/calendar, contrast across themes, dossier canvas, Still, settings previews, native archive navigation, gallery/reader isolation, twelve text apps, late search responses). No production data, activation, merge or deployment; physical Telegram gestures and exact-head CI remain separate acceptance.
