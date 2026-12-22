# Phone entry and unseen content (#37)

Plan: replace the date-first selector with portrait cards, retain historical appearance controls outside entry, and persist viewer-specific photo acknowledgements with existing album authorization. Use synthetic fixtures only. No runtime or access-list changes in this branch.

Implementation: two-column portrait entry, existing ACL-checked avatar references, initials fallback, collapsed author creation, story appearance selection moved to settings, server-owned per-viewer photo acknowledgement with ACL checks and persistent SQLite records. Counters appear on phones, Frames, app library, albums and unseen thumbnails; visible selector/launcher/album screens refresh on focus or every 30 seconds. Existing accessible photos start unseen for each viewer; no push delivery or message counters in this slice.
Verification: 61 local server tests passed before rebase; browser launch unavailable in WSL (missing libnspr4.so), hosted CI required for browser acceptance. No reader identities or story assets in source. Runtime rollout and reader provisioning separate.
