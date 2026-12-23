# PostgreSQL migration — verified offline bundle (#102)

Baseline: 60581824c51daeef23ba5028f2cffd5f736a67a9. Isolated branch fix/102-migration-bundle.

## Scope and acceptance before code
- First bounded slice: export a complete verified offline SQLite backup, including canonical and personal spaces, to private typed metadata and separately hash-verified originals/thumbnails. Preserve IDs, row order identifiers, sequence state, media receipt/outbox records and source schema evidence; exclude session secrets (source sessions must already be cleared).
- Explicitly reject incomplete/remote-only originals, unsafe paths, unknown binary columns and unsupported schema layouts. Do not touch the live DB, replace storage, change server behavior, or provision PostgreSQL yet.
- Acceptance: synthetic canonical/personal data and duplicate media, exact byte hashes and counts, snapshot remains unchanged, fail closed for corrupt/unsafe inputs; local test and public boundary check plus hosted CI.
- Existing separate relay journal is NOT exported; its independent backup and coordinated recovery are a cutover prerequisite.
- Read repository deployment/AGENTS and Velvet routing/AGENTS; inspected current store, backup and relay-related schemas. Production inspection was aggregate read-only, no data copied. WSL /tmp is full; isolated checkout and TMPDIR under home filesystem. PostgreSQL target must not share Diamond credentials or runtime.
