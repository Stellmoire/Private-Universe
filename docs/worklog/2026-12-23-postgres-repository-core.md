# PostgreSQL migration — repository core (#102)

Baseline: 8b3dde912f0aded9d53a8a54b462cc5d8e7ba5e1, stacked on #106.

## Scope before implementation
- Native PostgreSQL pool/transaction boundary with exact workspace registry validation, restricted database target, safe integer conversion, transaction-scoped search path and serialized writes per workspace. No arbitrary runtime SQL from clients.
- Implement sessions, workspace creation, phones, dated appearance, dossiers and basic album operations on the imported schema. Verify concurrent creation and isolation against disposable PostgreSQL 18.7.
- Keep production entrypoint on SQLite; incomplete repository is not selectable in production. Gallery upload/media, messaging, social and relay remain separate acceptance gates. No production, Diamond or bot changes.

## Implementation and evidence
- Native PostgreSQL pool transactions with repeatable-read snapshots for reads, transaction-local schema selection, registry validation, restricted-role/database/version checks and per-workspace advisory write locks. Workspace creation uses a separate registry lock; ID ranges are checked before exposing values through the JS API.
- Native sessions, phone/dated appearance, dossiers and basic album operations; canonical device outbox enqueue, personal limit and canonical/personal isolation. No production selection, complete HTTP backend or relay worker yet.
- Disposable PostgreSQL 18.7 test fixture: 4/4 PASS, including concurrent unique album IDs, one-self limit, session expiry/revocation, unpublished dossier ACL, date versions, confirmation to open a restricted album and new personal schema initialization. No production or Diamond writes.
