# Private Universe

An independent, mobile-first fictional-phone archive for an author and invited readers. This public repository contains source code and synthetic tests only.

## First slice

- Server-verified Telegram Mini App identity using Ed25519 third-party validation; the runtime needs the intended bot ID, **not its bot token**.
- A single configured author and an explicit reader allowlist; default denial. Restricted albums are author-only; all other albums are visible only to authorized readers.
- Create fictional phones and albums, manually upload selected PNG/JPEG/WebP/GIF files, view thumbnails and original images, swipe/zoom and browse in pages. Identical originals are deduplicated without mixing phone/album associations.
- Other home-screen applications are intentionally disabled pending later milestones.

## Development

Requires Node.js 22.22.1 (22.x). Install dependencies from the lock file and run the synthetic tests:

```sh
npm ci --ignore-scripts
npm run check
npm test
npx --no-install playwright install chromium
npm run test:browser
npm audit --audit-level=high
```

No bot token, production database or real identity is required for tests. CI runs on GitHub-hosted Ubuntu with read-only repository permissions, pinned actions and no production secrets. Do not copy real data or credentials into the repository, test fixtures or CI logs.

## Runtime / integration

See [deployment boundary](docs/deployment.md). Requires a separate HTTPS origin, a private data directory outside the checkout, and runtime-only configuration from the environment. The server binds to loopback. Set up a separately named Mini App in the existing bot only after HTTPS runtime and real-client verification; do not replace the bot's current menu or polling.

See [Epic #1](https://github.com/Stellmoire/Private-Universe/issues/1) and [Foundation #2](https://github.com/Stellmoire/Private-Universe/issues/2). No production data is included.

The gallery supports optional batch story/source dates, date filtering, per-image date corrections, idempotent retry of failed selected files, a media quota, free-space guard and verified private SQLite backups. See the deployment guide for operational limits.
