# #326 — OCI manifest identity correction

## Before work

Post-merge audit of #366, base 930a16311b2ebaad002f1d9f4224aa6ad3a7e679. Docker 29.1.3 containerd snapshotter actual staged candidate had OCI manifest digest as inspect Id and Descriptor.digest; exported index selected that exact manifest digest, while the config was a distinct content-addressed blob. Existing verifier correctly stopped on its legacy-only assumption. No candidate accepted, no activation. Bounded fix: preserve legacy config-ID validation and verify OCI image ID → manifest → exact config/layer descriptors and digests, matching inspected config and existing diff-ID/overlay inventory checks. Neutral fixtures and real local Docker synthetic archive test; no credentials, private data, permissions, production installation or activation. Owner #326. PR pending.

## Local evidence

Legacy config-ID route preserved. OCI manifest-ID route requires exact inspected descriptor, single selected index manifest, SHA-256 and size for manifest/config/every layer, legacy mapping consistency, inspected config/architecture/OS and original diff-ID ancestry/overlay verification. Reject duplicate archive members. Local neutral tests 17/17 and combined wrappers 12/12 PASS. Actual Docker 29 containerd local neutral overlay export verified with OCI-manifest identity. Initial neutral fixture directory mode rejected as expected; fixed fixture permissions only and repeated successfully. Post-merge #366 main push CI and shadow passed; exact merged native source neutral CI-2 exercise passed. Production candidate remains staging only; operational signature and independent acceptance not established.
