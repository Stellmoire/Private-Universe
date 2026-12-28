# #326 — exact selected APT archive cache
Base b3fca8f2d10019cc4a5deed44ea1d07e768c00c8. Actual main 52289368243 all seven jobs and six receipts verified, wall 135s. First cache saved only two archives (206325 compressed bytes) despite downloading 66.4 MB, so warm speedup is NOT proven. Hosted apt logs select amd64v3 repository packages with amd64 package identity; previous apt-cache metadata selector is insufficient (exact mismatch not yet captured). Local APT 3.2.1 read-only --print-uris with an empty archive directory and Acquire::ForceHash=SHA256 prints exact selected archive filename, size, SHA256. Use that selected plan instead of reconstructing candidate metadata. New v2 cache key, complete verified coverage required before save, no alternate sources or trust in cached bytes. Missing/unavailable plan => normal APT download; no save. Keep existing six lanes, required tests, signed index refresh and receipt semantics. No production changes. No Velvet quality catalog claims: public independent repository, no private paths or fixtures.

Implementation uses the fresh selected APT download plan (exact filenames,
sizes and SHA256 hashes) from an empty temporary archive directory, no
privileged invocation or downloads in the planning command. Cache v2
is keyed to the canonical exact plan digest plus image/architecture.
Only regular files with exact selected bytes enter or leave cache, and
all selected archives must verify before saving. Unsupported/empty plan
uses cold signed APT acquisition without cache save. No test or gate
changes. Neutral regression covers wrong hash/size, duplicate filename,
traversal, unsupported hash, symlink, tampering and incomplete coverage.
Local 30/30 CI tests PASS, real APT 3.2.1 read-only selected plan parse
PASS, exact workflow parity PASS. Hosted full cache collection and
subsequent warm download measurement still required.
