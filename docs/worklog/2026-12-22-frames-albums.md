# Frames album management — #52

Base: f1584e09127b430e3642f9b9b3e11b709213c558. Branch: feat/52-frames-album-management.

Goal / pre-change scope: author-only rename, visibility, manual cover, ordering, empty deletion, existing-photo move/copy within the same phone; four generic theme layouts. Preserve IDs and shared originals, keep ACL and explicit confirmation for visibility downgrade, reject duplicates atomically. No real content, production change or deployment. Video and trash are separate work.

Implementation: additive SQLite columns and durable album ID sequence; atomic mutation methods; authorized routes; album editors and viewer actions; per-profile Frames layouts. Local widget resolves moved photo through ACL-checked same-phone reference lookup. Empty-only deletion and same-phone transfers are intentional conservative boundaries. API regression coverage added; exact-head CI and browser acceptance remain required. Connector-only preparation; local execution not claimed.

Follow-up in the same branch: explicit photoId/null required for transfer; mobile browser regression creates, renames and deletes an empty synthetic album. Existing reader isolation checks retained. No CI or live result claimed before verification.
