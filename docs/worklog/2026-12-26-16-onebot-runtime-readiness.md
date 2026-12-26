# One-bot live readiness audit · #16 · 2026-12-26

Owner: Stellmoire/Private-Universe #16; related Stellmaria/Velvet #4622 and #4969.
Branch: ops/16-verify-onebot-runtime-20261226
Baseline main: 7d9ad31301ae88fb92e8e9d55c16727678e243ac
Scope: **read-only, fail-closed Docker runtime readiness checker** for the existing bot shared by Velvet Bot and the Velour relay.

## Before implementation

### Goal and ownership

The owner selected ONE existing Telegram bot, and production currently remains in safe Cloud mode. The shared Local API client Compose overlay merged in Velour #250 and the source-side callers are prepared in Velvet draft/ready PR #5071. A cross-container **live invariants** check is missing; a synthetic Compose PASS alone cannot show that the official API process, private network, exact common media bind and two clients are correctly configured. This slice adds a bounded inspection tool, not a deployment mechanism.

### Design

Implement `scripts/check_onebot_runtime_readiness.py` (Python standard library only) with two explicit modes: `--fixture` for fabricated, fake Docker inspect snapshots in CI; `--live` for an explicitly selected authorized host, using only `docker inspect` and `docker network inspect`. Both modes validate the exact three-party Local API transport contract and an isolated public app. Compare in-memory bot tokens without emitting token values or hashes. Refuse missing evidence. Require operator-provided immutable API image ID and network name. Report only fixed reason codes, never potentially sensitive inspect JSON, exception bodies or environment. Success is **post-switch runtime structure only**, not Telegram getMe, streaming, receipt, video, bot health, backup or production acceptance.

### Acceptance

- Strict single existing-bot identity; running official Local API and both client containers; API private-only network, no host port, rootfs RO, UID 10001, restrictive capabilities, no bot token in API env.
- Exactly the same Docker host source mounted at `/var/lib/velvet-telegram-files`: API read/write, main bot RO, Velour relay RO; clients have no access to the private API TDLib state.
- One named Docker-internal network on all three, no unexpected shared-network peers, and no direct relay egress; archive app not on the shared network and no Bot token/media mount.
- Local client flags are enabled only in post-cutover check; no automatic Cloud fallback, no bot logOut, file upload/download, container restart, network modification, secret or asset mutation.
- Positive and intentional negative synthetic fixtures (token mismatch, media paths, permissions, egress, extra peer, non-local client, wrong API image). GitHub-hosted CI via existing public-repo synthetic checker, using no production runners or secrets.

### Preflight and risk

Source status: Private Universe current main 7d9ad31301ae88fb92e8e9d55c16727678e243ac, #16 open, prior one-bot PR #250 merged with GitHub CI PASS. Velvet PR #5071 exact head 18debd994bcaecdea80ccc2f747b34a1920d6861 still pending required exact-head GitHub CI; source changes are not live. Runtime stage currently uses /var/lib/pu-telegram-files and is isolated from both production clients; hence a live check MUST fail until coordinated cutover. Existing archive retains 49 canonical and 1 encrypted My Space Telegram receipts, with independent encrypted recovery evidence; do not modify any original or topic.

Risks: Docker metadata can contain secrets. The inspection tool must capture stderr, suppress exception details, avoid process dumps, avoid tokens in argv and never emit raw environment. A green local fixture does not authorize logOut, deploy, deletion or a production rollout. No account IDs, paths, credentials, real fixtures or private repository source may enter this public repository.

## Implementation and verification

- Implemented pure stdlib `scripts/check_onebot_runtime_readiness.py`: explicit `--live` versus synthetic `--fixture`, fixed Docker inspect commands only, operator-reviewed immutable API image ID and network, invariant checking across bot, relay, official API and archive, fixed HOLD codes with no secret values, and no mutations. Checks both API and relay host port exposure; UID, image, transport opt-in, token equality in memory, exact shared media/isolated state bind (including host-root/nested or alias mount escape guards), API client/internal and separate API egress, and archive denial.
- Added `test/test_onebot_runtime_readiness.py` with thirteen synthetic guard tests, including token mismatch, Cloud accidentally enabled, mismatched host source, writable client mount, state leak, unexpected network peer, direct relay internet egress, wrong image or exposed API port, archive leak and fail-closed missing fields. `--fixture` is explicitly proven to never invoke Docker or print test tokens.
- Included the Python fixture suite in the pre-existing `scripts/check-onebot-local-relay-compose.sh`, already called by existing GitHub-hosted CI. Did not touch the private Velvet repository or production routes.
- Extended `docs/deployment.md` with the exact operator invocation and explicit warnings that structural PASS is NOT Telegram provider acceptance. The old stage container is incompatible and must not be used as evidence of live Local transport.

### Verification so far

- Python `unittest discover`: **13 PASS / 0 FAIL**; includes root `/` media source denial, nested TDLib state leak, alias mounts, mismatched tokens, unexpected network peers and public port denial.
- Synthetic Cloud + ONE-bot Local Compose and missing network/media negative cases: **PASS**; no container started by these checks.
- Python compile, Ruff F/E9: **PASS**.
- `npm ci --ignore-scripts`, `npm run check`, `npm run check:public`: **PASS**.
- Independent PostgreSQL18.7 and restore fixture: **29 PASS / 1 SKIP**.
- First concurrent `npm test`: 270 PASS / 1 FAIL / 2 SKIP (chronicle `fetch failed` while Node, PostgreSQL and Docker image build ran together). The same isolated chronicle test then **PASS** and serial full Node suite **271 PASS / 0 FAIL / 2 SKIP**, without changing unrelated code.
- First full browser run: **50 PASS / 1 FAIL**, a 6-second image-request timeout in Phones decorative layer under shared workstation load. Isolated exact file `test/entry-art.e2e.mjs`: **4 PASS**. Serial full rerun: **51 PASS**, plus **7 responsive Chromium PASS**. No unrelated UI code changed.
- Docker isolated container smoke: **PASS**, non-root, denied unauthorized access; downloaded base packages in a disposable local workstation image only.
- `git diff --check`: PASS before PR commit; GitHub-hosted exact-head CI pending. No API/token/network/host operations.
- No production Docker network, bot API process, credentials, token, receipts, backups or media changed; no `logOut` called.

## Operational hold

Even after this audit is merged, production switch requires independently accepted immutable API image/provenance, private network+host binds, exact same-token consumer inventory, host supervisor hold, pre-cutover fresh encrypted offsite restore, operator maintenance approval and real 20-32 MiB/HTTP Range/ACL/uncertain-send/Velvet watermark validation. A read-only structural PASS is necessary, never sufficient.
