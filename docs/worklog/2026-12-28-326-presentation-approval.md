# #326 — protected presentation transaction integration

Base 8d32ea7490d0c18753aacb6020ad9463762f4303 (#339). Unify the existing
recent-capture transaction with the one-shot approval and quiesced read-only
schema gates; do not introduce a service or second transaction engine.
Approval plan includes exact verified recovery proof digest and distinct
presentation policy. Both trusted callbacks required together in protected
mode; retain separate previously reviewed supervised API. No fallback to
fresh capture; no schema writes or production changes. Host CLI remains
fresh-only until independently attested current schema/storage epoch and
protected host proof acquisition are integrated. The new policy cannot
authorize the existing fresh mode.

RED tests observed on absent protected presentation parameters. GREEN:
compatible transaction/adapter 31/31, approval 6/6 PASS, including bound
proof, two no-op schema observations, no fresh snapshot/encryption/restore
wait, missing paired callbacks, and rollback on changed proof, schema or
approval. Full local unit and public boundary checks before push; exact
hosted CI and separate live acceptance required.
