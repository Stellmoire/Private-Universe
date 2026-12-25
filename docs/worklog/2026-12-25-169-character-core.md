# Character Core v1 — #169

Date: 2026-12-25
Owner issue: #169 (refs #1, #74, #76)
Baseline: 51b86df6eae07fa7f4a8acf1b7e85a11e0775a78
Branch: feat/169-character-core-v1

## Before implementation
Goal: define a provider-neutral, private, versioned character definition independent of the public dossier.
Scope: pure server domain functions, neutral tests and architecture contract only. Existing PostgreSQL workspace registry and scoped phone grants remain authoritative. No runtime routes, migrations, UI, inference, paid calls or deployment.
Acceptance: strict bounded validation, guest/cross-workspace denial, scoped coauthor draft-only access, optimistic concurrency and immutable approved snapshots. Existing application behavior is unchanged.
Risk: future adapters must resolve actor and phone/workspace from authenticated server state, not JSON supplied by a client. No in-memory persistence is presented as durable storage.

## Evidence
Focused unit tests supplied for schema, authorization and transitions; GitHub-hosted CI is the exact-head verification source. No live acceptance or production mutation in this slice.

## Main synchronization
2026-12-25: #159 entered main at 08b9bf7005bfa16d03c562daeb1a8b1b9e1f1051. Original exact-head CI 51803158392 passed. Core touches only four newly added paths; no overlapping main changes. Sync retains #159 and reruns full CI before merge.
