# Character Core and private AI roadmap

Issue #169, follow-up to #1/#74/#76. Domain contract only; no AI features are enabled by this change.

## Ownership
- Canonical character: canonical workspace and existing phone identity; owner approves versions, assigned coauthor may edit a draft for that phone. Normal readers have no access to private definitions.
- Personal character: server-resolved personal workspace and owned phone; canonical guest snapshots are never editable. Personal owners cannot write canonical data or another workspace.
- Approval is not public publication. Public reader admission does not grant model use, definition reads or access to personal memories.
- Never store real character content or account identifiers in public Git.

## Definition v1
JSON includes identity, personality, voice, behavior/reactions, lore references, relationship defaults, memory preferences, boundaries and example exchanges. Unknown fields and oversized content are rejected. Default memory preferences are off; dialogue activation and consent are separate future gates. Romance is off by default and the v1 contract only supports non-explicit romance. Adult status is a character attribute, not verification of the user's age.
Draft revisions use compare-and-swap. Approval emits a new immutable version, leaving earlier snapshots unchanged. No provider keys, model routing, hidden authorization flags, private transcripts or personal memories belong in portable character definitions.

## Next slices
1. PostgreSQL persistence: reviewed explicit migration for canonical and personal schemas (including provisioning, schema checks, backup/restore and offline import compatibility). Store a draft revision and approved version pointers separately from immutable version rows. Serialize compare-and-swap and version insert transactionally. Resolve phone existence, workspace, guest and actor grants from authenticated server state, not request payloads. Scope any read by the same checks; deny unless enabled.
2. Studio: phone profile entry, progressive editor, draft save/conflict handling, owner approval, private testing. Public dossier remains distinct; optional import is explicit and reviewed.
3. Dialogue gateway: provider-neutral context, bounded streaming, privacy and budgets; no paid calls without operator approval. Only permitted approved versions, never arbitrary client model credentials or URLs.
4. Lore and memory: author-approved world facts with per-character visibility and story-time admission; per-user/session memory and relationship scope, provenance, deletion and redaction. Resolve lore reference IDs server-side; IDs alone grant no access. No canon mutations from generated dialogue. Treat user text and retrieved memory as untrusted data.
5. Calibration: isolated test chats, proposed versioned corrections, neutral evaluation fixtures, no automatic edits to personality. Later public creator rollout requires separate access, abuse, retention, cost and legal review.

The module is intentionally not wired into the live application. The same domain model is used for future personal and canonical editor flows. Do not equate unit tests or merge with runtime acceptance.
