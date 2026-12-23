# Character agents — first isolated slice

The character runtime is separate from the model provider. A personal self phone can open a direct chat with a canonical guest. The user's messages and generated replies are ordinary private messages in that user's existing SQLite workspace. No agent can create canonical messages, access other chats, read unpublished dossiers, or change the character's canonical profile.

## Enable on the server

Default: off. Provide all three environment variables through the deployment's private configuration (never a client, repository, test fixture, or log):
- CHARACTER_AI_BASE_URL: administrator-selected HTTPS base URL for an OpenAI-compatible chat-completions API (including its API version prefix, if required).
- CHARACTER_AI_MODEL: provider model identifier.
- CHARACTER_AI_API_KEY: provider credential.

This adapter sends a JSON chat-completions request, with no redirects and a 45-second timeout. Compatibility with a particular live provider must be verified before enabling. No credentials or real character data are included.

## Use

1. Publish an approved character dossier. It is the authoritative personality context. The agent uses a published dated version as of the last message's story date when one is available; otherwise it uses the undated published dossier. An undated profile has no chronology guarantee, so do not put future-only facts there.
2. In your personal workspace, open a direct canonical guest chat from your self phone. Add a message as yourself.
3. Open “ИИ-персонаж · память”. Save important personal notes, if desired.
4. Explicitly consent to sending the dossier, notes and selected chat records to the configured external provider, then request a reply. This writes only to the same personal chat. If context changed during generation or the session expired, no answer is committed.

## Current memory behavior and limits

- Existing private message archive persists across restarts and provider changes.
- Personal notes persist in the existing personal SQLite or PostgreSQL workspace database and are included in private database backups.
- Recent context: up to 16 messages with a character budget.
- Retrieval: lexical overlap with the latest message from up to 500 most recent records; bounded additional context.
- No automatic semantic summaries, multi-chat memory, model-specific fine-tuning, full-world knowledge graph, automatic canon import, or always-on agent loop yet.
- Published profile fallback is explicitly undated; do not treat it as an earlier dated canon version.
- Only a deliberately initiated reply makes an outbound request. Each provider has its own data-retention rules; verify them before connecting real data.

## Database upgrade

Both repository backends implement the same private agent operations. SQLite creates the new personal-only table on opening a workspace. Fresh PostgreSQL imports and workspace creation use the extended schema; older backups without the table import it as empty. An already provisioned PostgreSQL database needs an explicit reviewed offline schema upgrade before running the new version; never silently add tables at startup. Verify migration, backup and independent restore with populated notes before cutover.

## Follow-on architecture

Add private, author-approved character persona rules separate from public dossiers; immutable/versioned facts with source references, character-specific knowledge permissions and branch/date bounds; episodic memory with evidence and edit/revoke UI; semantic retrieval over the complete authorized archive; structured automatic candidate extraction (never auto-promote a conversation into canon); provider settings with cost controls; regression tests for voice, knowledge boundaries, timeline, and cross-user isolation. Keep author secrets outside all character model contexts unless explicitly revealed through a canon event.
