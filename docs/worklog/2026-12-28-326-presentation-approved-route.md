# #326 — combine protected approval and recent recovery transaction

Base 8d32ea7490d0c18753aacb6020ad9463762f4303 (#339). Extend the existing
presentation transaction rather than introduce another operator. For the
approved route, require both protected one-time approval and actual
quiesced schema check; include the exact signed recent recovery proof and
journal/epoch boundary in the plan digest. Use a distinct approval policy
so the fresh and presentation approvals cannot interchange. Preserve the
legacy explicit supervision path separately. Recheck proof, schema and
approval immediately before switch. No fresh capture or encryption in the
approved presentation transaction. No arbitrary commands, schema writes,
new services or live actions.

Local focused tests: transaction/host 31/31, approval 5/5 PASS; RED/GREEN
verified. Includes omitted gate, drift/expiry/changed signed proof,
exact proof binding, no-op schema check twice, and rollback without
switch or fresh backup. Host CLI and trusted independent schema/storage
epoch acquisition remain pending; do not claim installed acceptance.
