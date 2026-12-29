# Dossier navigation and relationship reader — #259

Baseline 18a7ff2ec1eeaebd0c3f7041a99d940cd359c118. Owner issue #259, related #146/#223/#253. Bounded source-only reader improvement: glass sticky tabs with fallback, structured presentation of legacy relationship paragraphs, authorized exact-name directory resolution, return to originating reading state. Preserve all stored text, citations, dates, ACL and artwork; no private data in Git. Explicit persistent ID mapping is independently validated in the second bounded slice below; it is not inferred by name matching. Neutral browser regression and hosted exact-head CI required; no deploy.

Second bounded slice (owner issue comment): add optional version-local explicit heading/phone-ID bindings through the existing dossier field JSON. Server rejects invalid/duplicate/self/cross-workspace/guest targets; readback removes unavailable targets without falling through to guessed links. Author picker uses authorized directory, preserves original prose; explicit no-link option overrides automatic matching. Test API, reader publication, date isolation, editor round-trip, renamed target and safe back navigation. No schema change or deployment.

Local evidence on Node 22.22.1: dossier API 4/4 PASS; Chromium focused dossier/relationship scenarios 2/2 PASS after correcting a synthetic fixture newline escaping error; entry-art/native-inset regression 4/4 PASS on the initial glass slice. No actual user content was read or committed. Hosted exact-head CI and native Android Telegram live acceptance remain distinct.

Main advanced to 2879d625dd4f6d004bb8848afda4d7cdd9e184c7 during PR creation. Resolve CSS append conflict by retaining incoming #258 browser-session/header rules and appending only #259 dossier styles. Re-run focused browser, auth/workspace, API and public-boundary checks on integrated head.

Third bounded slice, owner request in PR #261: compact header only, based on existing short status/species fragments (maximum two, deduplicated). Exclude clan/organization, long or uncertain prose, and interactive citations in the header; the full versioned profile keeps all original text, citations and provenance disclosures. No data migration. Add neutral tests for normal, empty, long and uncertain fields, mobile widths, and editor round-trip.

Compact header local evidence: three focused Chromium scenarios PASS (existing dossier evidence/editor, relationship navigation, compact header with 320/393/1440 widths, empty/long/duplicate values and preserved source fields). Dossier API and entry-art/native-inset tests also PASS. No story content in fixtures; no deployment.

Fourth bounded slice: owner reported inconsistent psychology info controls. Legacy champagne phone-button selector has higher specificity than dossier info CSS and applies brown fill. Classify the info control as neutral velour-plain, preserving actual phone theme and archive styling. Verify real fixture themes and dialog behavior across all five palettes. Source-only, no data change.

Info controls regression: reproduced before fix on champagne (rgb(43,35,30) instead of transparent); after fix all five actual fixture themes have identical computed fill, border, text color and geometry, and working glossary dialog/focus return. Focused Chromium suite 4/4 PASS, including header, relationships and full dossier editor. No production changes.
