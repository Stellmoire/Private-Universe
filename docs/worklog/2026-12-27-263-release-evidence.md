# #263 — bounded release recovery handoff and supervised recovery units

- Before: #302 merged at 3f02cafc; two-host transport, independent restore and root signature verification accepted. Remaining scope: supervised scheduling and reusable release-operator proof handoff.
- Base: 3f02cafc250e91c22621cdf5c2ec1a97f5be6ec8; branch ops/263-release-evidence. Public fixture-only changes. No runtime or SSH policy changes.
- Scope: render constrained systemd service/timer without installation; publish exact already-sealed quiesced snapshot and wait for an independently signed receipt with bounded freshness/time; read untrusted ACK without symlink/FIFO traversal, bind exact live identity and original evidence; never authorize deployment.
- Acceptance: 15 Python synthetic tests PASS; Node wrapper PASS; systemd-analyze verify PASS on disposable fixture units; public-boundary/diff checks. Actual service installation, scheduler/cgroup/failure acceptance, capture producer, deployment integration and governed switch remain separate.
- Decisions: one CPU/2 GiB maximum, two-minute polling after service completion, 45-minute service deadline; provisional defaults require host capacity review. 300-second release wait/900-second capture freshness with fail-closed maxima. No automatic backup or staging deletion. No paid calls, real data or production credentials in source.
