# Silver Light on Phones

Refs #37. Retain both workspaces, safe areas, the centred portrait grid, notification counts, dossier controls and current roles. An optional read-only decorative pack supplies silent landscape and portrait loops with matching stills. Authenticated delivery uses existing sessions and byte ranges. The app falls back to its original UI when the complete pack is unavailable. No binary or story content in this change.

Node 22.22.1, Chromium 158 headless, FFmpeg. Local checks passed: syntax, public boundary, 93 Node tests, 26 browser tests with the approved pack. The focused browser test also passed without the pack. Verified source switching at 393x852, 1440x900, 320x640 and 844x390, reduced motion, card navigation and video teardown. The first run found a body background regression; removing that redundant gradient restored the existing test without altering it.

Hosted CI, release and native Telegram checks are separate. See docs/entry-art.md for installation and rollback.
