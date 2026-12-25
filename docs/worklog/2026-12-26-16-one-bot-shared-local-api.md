# Shared one-bot Local Bot API coordination — issue #16

Baseline: 129a544b4fc3945160c51a1c8d73431911a54045 on 2026-12-26, Stellmoire/Private-Universe main. Owner: #16. Related: #159, Stellmaria/Velvet #4622 and #4969.

## Before implementation

The owner selected **one existing bot** for both Velvet Bot and Velour; a second bot/second private forum is explicitly not required. The existing remote-only 49 canonical and 1 encrypted My Space originals retain their Telegram bot/chat receipts. The current production bot and Velour relay are both Cloud clients sharing the same token; official Local Bot API stage v10.5 runs in a separate private network without production clients. Never call Telegram logOut to test an unreviewed deployment.

Live read-only source evidence: the stage container uses UID:GID 10001:10001 and files directory /var/lib/pu-telegram-files; Velvet's LocalMediaPathWrapper expects /var/lib/velvet-telegram-files; Velour Local relay requires STORAGE_MEDIA_ROOT and absolute getFile.file_path to be identical. Bot, relay and staged API all run UID:GID 10001:10001, so a separate quota-backed filesystem can be mounted read-only into both clients, identically, with a restricted private network. Bot API owns writes; no Bot API token or TDLib state volume may be added to public app.

Goal: deliver a **default-off, review-only Velour relay overlay** that joins the already vetted ONE Local Bot API service owned by Velvet, through the private external Docker network. Velvet's existing deploy/server/local-bot-api.compose.yml already defines the official API server, with /var/lib/velvet-telegram-files and the matching clients' path. Do not define, build or launch a second API process in this repository. The Velour overlay only adds a private network attachment and an identically pathed read-only files mount, switches the candidate relay to Local, and retains existing identity and journal. Add synthetic Compose validation and deployment gates. This is a genuine missing infrastructure prerequisite, not a second bot nor production activation.

Acceptance: syntactically valid layered Compose with temporary fake credentials; EXACT media-path, UID, network and mount checks; one relay-only overlay service and no duplicate API; base cloud Compose remains unchanged; archive app receives no new access; shared network is externally provisioned and must be Docker-internal in live environment; official Velvet API service alone owns writable state/files; both main bot and Velour relay mount only media read-only; no production credentials/data in public files. Existing local test suite and GitHub hosted CI green.

Risks and boundaries: official Telegram Cloud logOut and 10-minute Cloud cooldown require a separate explicitly approved coordinated production cutover for BOTH applications, including same-token consumers outside these containers. This PR must not contain credentials, real bot/forum IDs, server commands against live containers, deployment, a runtime feature flag, bot session creation or any action that evicts new originals. Cloud remains active until live acceptance; if this code merges it is not acceptance of 20+ MiB video in production.

## Evidence

Preparation begun. Verification and PR lifecycle to be recorded as performed.

## Implemented code and isolated evidence (2026-12-26)

- Added review-only deploy/storage-relay.onebot-local.review.compose.yaml. It overlays the existing candidate relay, defining **zero extra API or bot services**, preserving the legacy receipt journal and alias, switching the relay to Local only when explicitly selected, and using a reviewed externally supplied Docker-internal network. Media mount is read-only at /var/lib/velvet-telegram-files, matching the existing Velvet official API Compose and LocalMediaPathWrapper; the app gets no Bot API network/media mount. The relay's direct Cloud egress is removed using supported Compose !override.
- Added scripts/check-onebot-local-relay-compose.sh with private umask and fake invalid credentials. It validates Cloud and layered Local Compose without starting a container, exact UID/security flags, unchanged archive, old journal, same bot credentials, no additional API server, no published port, read-only media bind and externally-provisioned network. Explicit negative tests prove missing media/network variables fail closed. Incorporated into the existing checked scripts/check-relay-compose.sh, which is already invoked by GitHub-hosted CI. Local Docker Compose version 2.40.3.
- Deployment documentation now records the owner's **single existing bot** decision. Previous #246 non-wired dual-bot prototype is not a deployment choice; existing receipt identity is retained. The official API server is owned by the Velvet repo, not duplicated in Velour. The operator must verify Docker Internal=true, same underlying media host source, same UID=10001, different write/read mount modes, correct Local session paths, off-host recovery, all same-token consumers and coordinated Cloud logout/cooldown before any activation.
- No production container, network, token, API application credential, relay journal, bot logout, album, original or secret changed. This is a staged review-only Compose contract; real Local Telegram acceptance is not claimed.

## Verification

- bash -n scripts/check-onebot-local-relay-compose.sh: PASS.
- bash scripts/check-relay-compose.sh: Cloud candidate and the added one-bot Local overlay PASS; missing network/media fail-closed PASS. No containers created.
- npm ci, npm run check, npm run check:public: PASS.
- npm test: 226 PASS / 0 FAIL / 2 SKIP.
- Isolated networkless PostgreSQL 18.7 and independent restore fixture: 27 PASS / 0 FAIL / 1 SKIP.
- npm run test:browser: PASS including responsive Chromium 7 PASS in final subsection.
- git diff --check: PASS before commit.
- Live read-only operations: original protected dual-primary ciphertext SHA verified on Velvet and CI-2, independent CI-2 50-original restore attestation verified; live Private Universe, Velvet Bot and Cloud relay all healthy. Existing staging Local API runs UID10001 with separate 0700 state/files; live shared private network is **NOT YET PROVISIONED**, no same-token Local clients attached. The prior staging media path is not production-compatible and must not be used by itself for Velvet Bot.
- A separate read-only source audit in Velvet main identified Cloud-direct same-token call paths in Gemini Web owner alerts, Arthur storage gateway and server supervisor; those need coordinated opt-in or quiescence. This PR changes none of them.

## Release hold and next steps

The externally shared Docker-internal network and a single official API server using /var/lib/velvet-telegram-files must be reviewed together with the existing Velvet Local API overlay. This repo has no rights to activate the main bot Local session. Required before live cutover: all same-token HTTP and polling consumers inventoried, reviewed live service credentials/image, remote-only originals independently restored, abort/rollback with Telegram 10-minute Cloud cooldown, approved change window, real synthetic >20 MiB Telegram getFile and denied user/Range checks, and postcutover rebackup. No production deploy or bot logout is authorized by a green CI result. #16 remains OPEN.

## Main synchronization

Before the first commit, origin/main advanced from the captured baseline
129a544b4fc3945160c51a1c8d73431911a54045 to
096b4ba38bc963ecae106eea4cb3afee3358e6ad (AI pilot #222/#235).
Compared the incoming changed-path list against all 5 bounded files of this
slice: no overlaps. Rebase onto exact current main without widening the
scope; old-baseline tests remain historical, and exact new-head CI required.
