# Messenger foundation — #14

Shared conversations, member-constrained message authorship, unique direct pairs, private-by-default group and direct chats, explicit authored local fictional minute timestamps, stable chronological cursor pagination. Author can create chats and append text from any participant; readers only see explicitly shared chats. Mobile layout renders outgoing/incoming from the selected phone, using permitted contact avatars. No real Telegram transport or actual story content in public code. Attachment/audio/call events, contact aliases, message editing and bulk story import remain separate slices. Synthetic API and mobile regression evidence required before release.

Integrated main after duplicate-upload guard merge; preserve both modal navigation and chat navigation, plus both CSS blocks. Re-run combined API and browser tests.
