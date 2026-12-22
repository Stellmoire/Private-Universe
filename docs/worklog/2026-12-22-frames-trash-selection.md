# Frames trash and selection — #55

Base 64c4495daa3ef871c78d7bdc44a510feefba7d0a. Branch feat/55-frames-trash-selection.

Goal: recoverable deletion without physical data loss, author batch selection (max 100), atomic selected same-album transfer, favorites and dated/undated smart collections. Additive trash metadata, preserve stable IDs and original album, hide trashed media from active ACL paths including appearance, retain quota until explicit purge; protect album while trash exists. No expiry. Existing hard-delete API remains for old clients; current UI uses recoverable deletion. No video or runtime changes. Separate video design required for validated containers, streaming and thumbnails.

API and synthetic mobile regression added. Exact-head CI and live acceptance pending. Connector-only source preparation; local execution not claimed.
