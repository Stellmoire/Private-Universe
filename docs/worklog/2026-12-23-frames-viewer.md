# Frames viewer performance and mobile controls — #88

Base: 281f0535de5c28130d78bd31c5e78e3aa4113c3e. Branch: fix/88-frames-viewer.

Before changes: mobile recording showed partial progressive original loads and repeated waits. Current viewer sets original src on each render, including favorite mutations; no adjacent prefetch. Bound the change to Frames UI; keep server authorization, archive originals, video path and personal scope. Acceptance: immediate thumbnail, fully decoded original, bounded memory-only neighboring prefetch, no stale swaps after navigation/close/hidden state, accessible controls, compact album management, mobile safe-area spacing. Synthetic fixtures only. No deployment.

Implemented: authorized thumbnail while original fetch/decode completes, current/adjacent decoded original object URLs with 30-second reuse window, at most three bounded image entries and one optional adjacent prefetch after the current image; no persistent cache. Cancel/revoke on navigation out of viewer, close, document hiding, route/session/ACL invalidation; same-photo favorite changes reuse the existing image. Full-screen control toggle preserves close/reveal; collapsed album controls move onto album cards; bottom safe-area spacing uses native and browser insets. Video path unchanged.

Verification in isolated WSL checkout, Node 22.22.1 and Chromium: npm run check PASS; npm run check:public PASS; npm test 93/93; npm run test:browser 26/26. Delayed synthetic original confirms preview before decode, two originals for two adjacent photos including return and favorite, chrome toggle and media URL cleanup; personal scope path and role isolation verified. Native Telegram physical acceptance and live transfer timing not performed. No production changes.
