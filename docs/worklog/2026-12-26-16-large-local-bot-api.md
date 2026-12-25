# Large-file Local Bot API preparation — #16

Baseline: `25f649f5092a2de288f550485470a478bfaaea68` on 2026-12-26, `Stellmoire/Private-Universe` main. Owner: #16. Related: #159 (My Space encrypted storage).

## Before implementation

Goal: allow safe bounded MP4 uploads above the existing Cloud Bot API readback ceiling of 20 MiB when the separately approved Local Bot API transport is available, without weakening media ACL, encryption, verified readback, retries or protected off-host recovery. Historical files may remain on the server; new original copies must not be deleted until independently verified remote storage.

Scope: explicit conservative video limit, request/client validation, personal remote-reader budget, native backup/import media bounds and neutral synthetic regression, plus documented coordinated cutover requirements. Existing images retain the stricter image cap; Cloud transport remains strictly limited to 20 MiB. No real Telegram credentials, user media, root-owned config, provider logout or production cutover in this code PR.

Acceptance: synthetic >20 MiB H.264 MP4 can be validated, uploaded through HTTP, retrieved with byte ranges subject to existing ACL, exported and restored; other routes and files remain bounded; fake Local Bot API verifies whole-file upload and exact secure local getFile readback; cloud >20 MiB defers without evicting source; existing full Node and PostgreSQL CI pass. A live test bot and isolated Local Bot API must separately accept an actual >20 MiB upload + restart/readback before owner-bot transport cutover.

Risk: 1 GiB production container cannot safely buffer multi-hundred-megabyte videos, so begin with a small explicit maximum and leave larger files blocked until streaming implementation. Telegram Cloud/local bot migration requires the bot's `logOut` and has a 10-minute reverse-login restriction; do not activate unless an operator has vetted the exact identity, shared consumers, recoverable journal, private mount, network and rollback. Existing media receipts must remain bound to the same bot and forum.

## Evidence

Preparation only. Exact-head tests, PR/CI and separate live acceptance to be recorded as performed.

## Implemented code and isolated evidence (2026-12-26)

- Added server/media-limits.mjs: bounded MP4 32 MiB and native format-2 binary metadata ceiling; images remain 16 MiB. Legacy non-remote local-mode admission remains 16 MiB.
- App advertises provider-negotiated image/video admission through authenticated /api/storage, checking the verified relay maxBytes (with conservative 512-byte encrypted My Space margin) BEFORE local persistence. Browser uses this bound and reports rejected files. Runtime passes the verified provider ceiling independently for canonical and My Space Telegram-primary.
- Increased bounded MP4 inspector, encrypted workspace reader cache and PostgreSQL backup/restore binary guards to 32 MiB. Retained all codec, duration, dimension, ACL, authenticated HTTP ranges and disk-quota constraints. NO large-file streaming or 2 GB support claimed.
- FFmpeg/ffprobe created real valid one-second H.264 MP4 padded by a valid free box to 23,070,513 bytes (>20 MiB). Video inspector and HTTP upload passed with original SHA, authenticated byte-range 206, invalid-range 416, unauthenticated 401; Cloud20 simulated bound returned 413 BEFORE photo insert.
- Local adapter synthetic official sendDocument/getFile 24 MiB video readback and SHA verification PASS; My Space cache 24 MiB and >32 MiB rejection PASS.
- npm ci PASS; npm run check PASS; npm run check:public PASS; full Node suite 222 PASS / 0 FAIL / 2 SKIP; disposable networkless PG18.7 and independent restore 27 PASS / 0 FAIL / 1 SKIP; review Compose synthetic PASS; real main SQLite smoke /healthz PASS; git diff --check PASS.
- Read-only live operator inspection: official TDLib Local Bot API version 10.5 stage running on Velvet, pinned image sha256:bf94a869d143fa48dc5ff8a0a3be7f45623ac841805a8c7e7f024b88ef0315d9; isolated internal/egress networks, UID10001, read-only and cap-drop, no host-published API port, zero restarts; confined tokenless TCP listener probe PASS. This is NOT a real Telegram upload.
- Production remains Cloud relay / 20 MiB. No real bot token, forum/user data, cloud logOut, runtime reload, owner data or backup was modified in this work slice.

## Remaining operational gates (NOT ACCEPTED)

- Dedicated test bot/channel credentials have not been independently provisioned/verified. No real >20 MiB Telegram send+getFile, path-bound relay read-only mount, exact SHA, restart, duplicate, foreign-denial or outage acceptance. Stage TCP readiness is not live Telegram evidence.
- Same-token production consumers and the 10-minute Cloud cooldown after Telegram logOut require explicit reviewed operator cutover, backup+independent off-host recovery, receipt/topic reconciliation, secure private mounts/networks and safe rollback. Do not execute logOut or alter the working production storage bot without these prerequisites.
- No production deploy / Local cutover / large-video acceptance claimed. Bigger-than-32-MiB video needs separate streaming ingestion, delivery and restoration. Existing files and independent protected backups preserved.

## Next

Review bounded PR and exact-head GitHub-hosted CI. Execute isolated real >20 MiB test-bot acceptance, then separately coordinate production bot transport activation under accepted rollback runbook.

## Final browser regression

- npm run test:browser: PASS including desktop/mobile responsive Chromium, authenticated gallery/messenger/browser suites; no production browser data used.
- Server process health smoke after fixing scope of independent personal retention flag: PASS.
