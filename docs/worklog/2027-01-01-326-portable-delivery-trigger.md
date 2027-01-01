# #326 — Portable delivery trigger

Date: 2027-01-01

Baseline: `d83c73e2a78e1ee01275371c21967f403140eaf8`.
Owner: #326; recovery policy #263.

## Before implementation

Goal: remove the interactive terminal dependency from routine delivery using a fixed systemd entry, portable between enrolled production hosts. No second CI, release engine, provider API, automatic approval or independent signature. Keep the existing protected operator and release lock authoritative.

Scope: reviewable, disabled-by-default service/timer definitions, bounded local unit validation, installation and replacement runbook. Do not install on real hosts in this PR. Preserve all UI/compatible/server policy distinctions; the existing explicit UI route remains a separate integration gap. No application rebuild for this source-only slice.

Acceptance: exact fixed launcher, no host/provider identifiers or caller inputs, serialized oneshot execution independent of SSH, no automatic service restart, no deadline killing the running transaction, existing nonce and journal gates preserved. Test unit syntax and source-only delivery classification. Polling should be measured before live enablement; repeated provenance downloads and failure/HOLD handling need operational review.

Risk: an installed root timer can invoke the existing operator only within its protected approval boundary. A hard host loss still requires journal reconciliation. New hosts require independent enrollment and recovery validation. No actual runtime configuration, secrets or private identities in this public repo.


## Implementation and evidence

Added two fixed static units and role provisioning/retirement instructions in `ops/systemd/`. The service is a serialized root-owned oneshot using the existing immutable launcher and `server-deliver-main`. The timer is disabled by default (source files only). No hostnames, new credentials, arbitrary commands, new public CI access, or application runtime changes.

Local `systemd-analyze verify` on both exact unit contents passed with exit 0. Unit SHA-256: service `b6a0214462b45862cd7af4d3ca522cb6ad2db7950cc04effaf24c933deb5616f`; timer `0dc3ac9992f6fb8cb0a4fa7ce6b13ebf54b8ff48186de7578eb03bc88dbd4b0d`. Hosted CI and actual installed-host acceptance are separate. No live installation or activation. The existing explicit UI route, idle polling optimization, and portable recovery enrollment remain open; the timer is not a complete autodeploy solution.

## Follow-up: idle polling

Hosted CI run 53140416004: five lanes passed, PostgreSQL fixture image download failed with registry connection reset (Docker exit 125), aggregate failed. Requested failed-job retry; no CI gate disabled.

Bounded follow-up: avoid downloading CI receipts on each poll when the fetched main is exactly the already accepted live revision, the protected request and artifact identify that live revision, no queued policy is configured, and the existing journal/capture identity checks pass. Return an explicit non-authorizing idle observation with `ci_checked: false`, not a green CI result. Never shortcut a new target, source-only advance, unresolved request or queued scope. Recheck remote main and protected inputs; continue using full existing verifier for all other cases. Tests cover idle, mismatched artifact, changed remote and normal stage/reuse. Quality review is source-based in this independent repository; Velvet quality catalogs do not attest these files.
