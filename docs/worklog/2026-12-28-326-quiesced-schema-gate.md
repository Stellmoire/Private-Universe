# #326 — quiesced schema gate in the existing protected host transaction

Base a185f5557ff37d45110852d5a1cd48319e686209 (#338), exact source and previous
CI receipt acceptance. Bind the new policy to the existing one-time approval
and candidate image. Read-only probe with fixed CLI, no remote command, no
network, non-root, read-only filesystem, two exact private bind mounts and
explicit minimal DB environment. Reject ambiguous/noncanonical mounts, ambient
credentials and wrong role/container/image. Require verified no-op; persist
only schema-plan digest, recheck after capture and immediately before switch
under existing lock. Pending, reconciliation-required, malformed, unknown or
drifted schema holds and existing rollback resumes unchanged runtime.
Legacy explicitly supervised path retained; no live invocation, schema writes,
new service or permissions. Recent-capture and schema-changing branches remain
separately governed.

Local tests: schema probe 3/3, compatible transaction/adapter 28/28, approval
5/5, Node wrapper 3/3 PASS. Actual disposable PostgreSQL 18 source 34 PASS,
1 conditional SKIP; independent restore 1/1 PASS, including two invocations
of the real read-only CLI with identical no-op result after all sessions close.
The protected probe path is only for exact unchanged-backend candidates
containing the reviewed CLI, with canonical private socket/file bind mounts;
no claim about the existing live image or host.

Additional local-only Docker rehearsal: exact fixed read-only probe command
ran twice against an independently restored disposable PostgreSQL 18 instance
using a temporary synthetic image based on the locally available Node 24
image, with reviewed server files and existing locked fixture dependencies.
Both results were identical no-op. Temporary image/containers removed by
the fixture cleanup. This is not the pinned Node 22 production image or a
live-host acceptance. Full local suite 316 PASS / 2 conditional SKIP / 0 FAIL,
public boundary 530 files PASS. Exact hosted validation required.
