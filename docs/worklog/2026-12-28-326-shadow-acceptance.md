# #326 — operational shadow acceptance and rollout boundary

Base 47ccbbb6d28626804f30728e347df62645f856e7. #344 verified exact hosted
tree and all six lane artifacts, 7/7 jobs, 125 seconds wall, 381 runner
seconds. All four media lanes restored 81/81 verified FFmpeg archives,
66379938 bytes each; APT downloaded zero bytes for those archives. Browser
dependency installation remains separate (22.2 MB). Full #344 main CI pending.

Bounded docs-only slice: remove obsolete legacy commands from the primary
operator procedure, define evidence and freshness requirements for a real
paired observation, distinguish diagnostic match from safe rollout. This
ordinary runbook correction is eligible for shadow measurement after full
PR/main CI. No test removal, workflow, runtime, permission or release change.
