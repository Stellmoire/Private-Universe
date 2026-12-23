# Verified original read cache — #16

Plan: add a bounded, process-local cache to the existing storage outbox's verified-read boundary. No new transport, public URL or credential access. Keep the receipt confirmation path fresh and independent of cache hits. Preserve all local originals and existing storage quotas in this slice.

Implementation: confirmed-receipt identity is checked before every cache read and after remote awaits. Byte length and SHA-256 are verified on each miss; returned buffers are isolated from the cache. Limit retained payloads to 32 MiB/128 entries by default, with a five-minute absolute TTL and LRU eviction. Oversized entries are not cached; one remote original may be in flight, identical concurrent misses coalesce, and a distinct miss fails closed. Remote cache misses share the outbox's serialized transport lane. This internal accessor must only be invoked after application-level ACL checks. It is not a migration or backup proof.

Actual: 22 targeted synthetic tests passed on Node v24.22.3 in an isolated checkout of main at 699892b42afcb9acb37e9b4df6810dcbc4da168f, including 8 new cache/integration tests. No real Telegram calls, user content, runtime configuration, deployment or original deletion. The repository's supported Node 22.22.1 and broader hosted CI remain required.

Remaining under #16: wire the accessor to authenticated gallery/attachment/appearance/video routes with fail-closed ACL rechecks, add explicit remote storage state and byte accounting, verified independent backups, reversible migration, real private forum acceptance and separately approved cache eviction/deployment. Personal-workspace storage must preserve separate ownership boundaries. Do not remove local originals in this PR.
