# Explicit cloud relay bridge — #16

Plan: allow verified original mirroring within the hosted Telegram API download cap without moving the existing bot or interrupting polling. No automatic fallback; Local Bot API activation remains separate.

Actual: trusted relay explicitly selects cloud or local transport, with fixed API origins, redacted errors, strict relative file paths and bounded readback. The existing journal, registered-topic scope, SHA-256 checks and deduplication are retained. The client negotiates the relay size limit and the worker defers oversized originals before reserving any external operation. Default local transport and default local-only app storage remain unchanged.

Evidence: regression tests cover cloud identity, original byte equality, malformed paths, size mismatch, HTTP failure, size cap and safe queue deferral. Exact-head test results recorded on PR. Live approval, recipient scope, actual upload/readback and coordinated Local Bot API cutover remain separate gates. No production token switched.
