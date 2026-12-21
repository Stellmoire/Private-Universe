# Verified media storage boundary — #16

Plan: preserve the existing gallery and SHA-256 deduplication while preparing a separate private Telegram storage identity. Review the already implemented official Local Bot API deployment pattern; keep the existing bot transport and shared archive unchanged. This public repository contains only independently authored interfaces and synthetic fixtures.

Actual: added a disabled-by-nonintegration storage boundary and additive SQLite receipt journal. It reserves a content digest before network work, records a remote receipt before verification, requires exact size and SHA-256 readback, resumes verification without sending again, and refuses blind resend of pending or uncertain requests. No transaction spans a remote request. The transport must enforce read limits before allocation. The module is not called by the existing application; there is no production schema change, network request, secret, media migration or local deletion.

Tests: synthetic restart, exact duplicate, concurrent reservation, uncertain remote outcome, failed/corrupt readback, malformed receipt and size/type bounds added. Hosted CI result pending at authoring; do not claim live acceptance.

Remaining: real Telegram document adapter, durable operator reconciliation for uncertain sends, identity binding, streaming/cache and quota enforcement, integration with the existing ACL/gallery, encrypted independent backup and restore, private test credentials, private channel, isolated official Local Bot API image/security acceptance and >20 MiB synthetic Telegram round trip. Decide encryption before real-content migration. Preserve all originals until verified migration and rollback acceptance.
