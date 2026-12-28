# #358 — Native handset UI redesign

Baseline bdd8a2a94c0d882702799664216879cf9ef6913e. Owner-approved consolidated redesign; no private screenshots or content. Scope: settings, crop, paired wallpaper, Tact, native text apps; preserve five theme identities, APIs, ACL, localization and AI boundaries. Related #284/#114/#146/#271/#292/#280; locale PR #298 remains independent. Acceptance: focused browser coverage, syntax, unit and public checks, exact-head CI; no deployment. Initial slice: isolate Tact compose, add avatar/search picker, contextual group title and Back; compact settings preview and sound controls. Other scope remains open in the same PR.

Initial changes: isolated compose surface, Back/cancel, avatar-based searchable participant picker, group-only title, compact theme/appearance/sound UI. Added focused browser assertions. Public boundary PASS (581 tracked files); node syntax and staged diff check PASS. Full browser and unit tests not yet run; remaining scope in issue #358.
