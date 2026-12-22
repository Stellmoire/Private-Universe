# Non-root container source permissions — #16

Observed: a production candidate built from a checkout created with umask 077 had EACCES on the relay entrypoint when executed as the default non-root user. The running service remained healthy. A fresh git-archive build context with normalized public code permissions was built and independently verified: non-root syntax/import and public asset access PASS. No activation.

Fix: normalize only public application code and package metadata within the image. Keep the private data directory mode 0700 and existing non-root runtime. Hosted smoke builds from a restrictive synthetic checkout context and verifies imports and public assets as both supported runtime UIDs before existing health/authorization tests. No production config, credentials or content in CI. Exact-head CI required.
