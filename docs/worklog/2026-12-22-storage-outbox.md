# Velour storage outbox and opt-in forum mirror — #16

Plan: bind the existing device/gallery lifecycle to the approved private forum without blocking application requests or deleting any local media.

Actual: install additive SQLite outbox tables and triggers in the gallery database migration. A phone insert queues topic creation, a photo insert queues its SHA-256 original and originating device, and migration backfills existing phones and distinct originals. Enqueue participates in the same transaction as the local record. Default mode remains local; no remote requests are made unless an operator explicitly configures telegram-forum-mirror.

The background worker verifies the configured bot identity and forum permissions before use. It processes one operation at a time; a device topic is required before uploading its media. Receipt and original SHA-256 readback are verified. Ambiguous topic/document sends are not blindly retried, while readback of an existing receipt may resume without uploading again. Local originals remain authoritative; current ACLs and gallery API are unchanged. Existing topic bindings are not deleted automatically. Cross-device duplicates share one original receipt, located physically in its first storage topic.

Configuration (private operator environment, never commit values): MEDIA_STORAGE_MODE=telegram-forum-mirror; STORAGE_BOT_TOKEN; STORAGE_CHAT_ID; STORAGE_MEDIA_ROOT. The configured storage bot must match the Mini App bot identity in this shared-bot deployment. This mode requires coordinated cloud-to-local migration of all same-token consumers and the dedicated read-only media mount; do not activate it in a running cloud-bot deployment. Local mode works without these settings.

Tests: synthetic transactional enqueue/rollback, existing-data backfill, restart, cross-device original reuse, uncertain sends and readback recovery. CI and live acceptance are separate.

Remaining: durable rate-limit/retry scheduling, operator reconciliation of uncertain sends, deletion/cancellation policy for queued media, bounded cache and remote retrieval integration, secure credential provisioning, same-token consumer inventory, isolated live forum acceptance and coordinated production activation. No local original removal, live Telegram requests, or runtime changes in this PR.
