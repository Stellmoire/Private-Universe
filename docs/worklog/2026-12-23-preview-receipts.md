# Frames preview receipts and mobile polish

Refs #88, #37, #91, #93 and #96. On the mobile fixture, three quick views with 1600 ms original latency previously generated zero receipts. Count an authorised, decoded preview in the active, visible viewer. Keep the original as a fallback and avoid duplicate writes while pending. Retain the grid on close and reconcile album and workspace counts after server confirmation. Failed writes leave the item unseen. No changes to permissions, media endpoints or storage.

Hide initials during real portrait loads, give foreground image requests higher priority, soften the top of Silver Light, pin dossier tabs and let long facts span both columns. Keep character themes in Frames, show loading placeholders with retry, simplify gallery chrome and preserve 44 px controls.

Local synthetic evidence: Node 22, Chromium, test artwork outside Git. Three previews produced three receipts, both album counters cleared, and a delayed final receipt was reflected after returning to the album list. Checked narrow 320 px layouts, including the dossier action row and empty albums. No private captures included. Native Telegram and production acceptance are separate.
