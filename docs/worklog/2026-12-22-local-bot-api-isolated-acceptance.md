# Local Bot API isolated acceptance — #16

This procedure prepares a dedicated storage test identity. It does not modify the main application, its database, existing bots, or existing log/cache channels.

## Prerequisites
- Verified official Local Bot API image with current security scan, exact local image ID and recorded provenance.
- Exact reviewed Private Universe image containing the acceptance runner. Both images must be local; no automatic image pulls.
- Dedicated test bot created with BotFather and a separate private Telegram channel. Grant the bot permission to post documents; verify membership and ensure no existing bot process shares its token. Do not use the main application bot.
- Telegram application API credentials obtained through my.telegram.org. Keep the two credential files outside this repository, mode 0600, accessible only to the operator. Never send or commit secrets.

The application credential env file contains TELEGRAM_API_ID and TELEGRAM_API_HASH only. The test bot env file contains PU_STORAGE_BOT_TOKEN and PU_STORAGE_CHAT_ID only. No credential values belong in this document.

Before activation, ensure the test bot is not in use by another transport. If previously used with the hosted Bot API, follow the official logOut and cooldown procedure for that dedicated identity. Do not migrate any existing production bot token.

## Isolated staging
Use a dedicated staging directory with an operator-only parent, distinct state, media and acceptance journal subdirectories, each mode 0700 owned by the staging container UID/GID 10001:10001 (account for user namespace mapping). Require quota-backed storage and adequate free space before starting. Never mount the main application data. The media mount is read-only for the acceptance client.

Set these non-secret environment variables to the reviewed local image references and absolute paths:
- PU_LOCAL_API_IMAGE
- PU_ACCEPTANCE_IMAGE
- PU_TELEGRAM_APP_ENV
- PU_STORAGE_BOT_ENV
- PU_TELEGRAM_STATE_DIR
- PU_TELEGRAM_FILES_DIR
- PU_ACCEPTANCE_STATE_DIR

Verify both image IDs against the recorded review receipts and ensure directory ownership, modes and quotas. From the reviewed repository:

```sh
docker compose -f deploy/local-bot-api.compose.yaml config --quiet
docker compose -f deploy/local-bot-api.compose.yaml up -d telegram-bot-api
PU_ACCEPTANCE_CONFIRM=synthetic-only docker compose -f deploy/local-bot-api.compose.yaml --profile acceptance run --rm acceptance
```

The acceptance runner generates a deterministic synthetic BMP larger than 20 MiB, checks bot and channel identity, uploads a protected document, persists a receipt, downloads the exact original and verifies SHA-256. A successful rerun with the same journal downloads the same document without sending again. Uncertain sends require reconciliation; never delete the journal or retry blindly. Do not inspect raw Bot API logs or token-containing filesystem paths. The API has no published host port and no persistent raw container logs.

Record synthetic size, digest and terminal result. Stop only the staging project after acceptance. Preserve the journal and remote document until the acceptance and recovery review completes. No production activation is authorized by a successful synthetic test alone.

## Worklog
- Added independent two-network Compose staging topology with no published port, nonroot execution, resource bounds, explicit read-only media mount and no gallery mounts.
- Added deterministic synthetic >20 MiB fixture, explicit acceptance guard, durable receipt, readback and repeat-run tests.
- Existing application paths and storage remain unchanged. Live acceptance requires private credentials, isolated host provisioning and a real Telegram round trip.
