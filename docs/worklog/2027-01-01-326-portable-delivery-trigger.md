# #326 — Portable delivery trigger

Date: 2027-01-01

Baseline: `d83c73e2a78e1ee01275371c21967f403140eaf8`.
Owner: #326; recovery policy #263.

## Before implementation

Goal: remove the interactive terminal dependency from routine delivery using a fixed systemd entry, portable between enrolled production hosts. No second CI, release engine, provider API, automatic approval or independent signature. Keep the existing protected operator and release lock authoritative.

Scope: reviewable, disabled-by-default service/timer definitions, bounded local unit validation, installation and replacement runbook. Do not install on real hosts in this PR. Preserve all UI/compatible/server policy distinctions; the existing explicit UI route remains a separate integration gap. No application rebuild for this source-only slice.

Acceptance: exact fixed launcher, no host/provider identifiers or caller inputs, serialized oneshot execution independent of SSH, no automatic service restart, no deadline killing the running transaction, existing nonce and journal gates preserved. Test unit syntax and source-only delivery classification. Polling should be measured before live enablement; repeated provenance downloads and failure/HOLD handling need operational review.

Risk: an installed root timer can invoke the existing operator only within its protected approval boundary. A hard host loss still requires journal reconciliation. New hosts require independent enrollment and recovery validation. No actual runtime configuration, secrets or private identities in this public repo.
