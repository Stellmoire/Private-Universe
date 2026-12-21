# Security

This source repository must never contain real user data, creative content, bot tokens or runtime credentials. Synthetic tests only. Report potential exposures privately to the repository owner; do not include sensitive data in public issues, logs or pull requests.

The server requires verified Telegram identity and an explicit allowlist, validates the configured bot ID without its token, and checks server-side roles and media access. See docs/deployment.md for isolation and operational acceptance requirements. Do not weaken authentication for unsupported clients.
