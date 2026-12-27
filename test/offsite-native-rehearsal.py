"""Developer-only full worker rehearsal from the existing synthetic PG fixture.

Generate a NEW synthetic serial source using scripts/test-postgres-fixture.sh
(source phase), then pass that private fixture root. Never use a real backup,
key, endpoint or database. The protocol is exercised in-process, not over SSH.
"""
import argparse
import io
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from ops import offsite, recover_once, restore_snapshot  # noqa: E402


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("fixture-root", "work-parent", "pg-bin", "pg-share", "node"):
        p.add_argument("--"+name, type=Path, required=True)
    p.add_argument("--pg-lib", type=Path)
    a = p.parse_args()
    os.umask(0o077)
    assert os.geteuid() != 0
    assert a.fixture_root.is_absolute() and re.fullmatch(r"vu-restore-fixture-[A-Za-z0-9]+", a.fixture_root.name)
    fd = offsite.dir_fd(a.fixture_root, os.getuid(), 0o077)
    os.close(fd)
    assert a.fixture_root.resolve() == a.fixture_root and a.work_parent.is_absolute()
    bundles = list((a.fixture_root/"source").glob("bundle-*"))
    assert len(bundles) == 1
    root = Path(tempfile.mkdtemp(prefix="vu263-e2e-", dir=a.work_parent))
    print("SYNTHETIC_E2E_ROOT", root, flush=True)
    for name in ("sealed", "export", "recovery", "acks", "work", "native"):
        (root/name).mkdir(mode=0o700)
    bundle = root/"native"/bundles[0].name
    shutil.copytree(bundles[0], bundle)
    db = sqlite3.connect(root/"native"/"relay.sqlite")
    try:
        db.execute("CREATE TABLE fixture (id INTEGER PRIMARY KEY, label TEXT)")
        db.execute("INSERT INTO fixture VALUES (1, ?)", ("synthetic receipt",))
        db.commit()
    finally:
        db.close()
    manifest = json.loads((bundle/"manifest.json").read_text())
    with tarfile.open(root/"native.tar", "w") as t:
        t.add(root/"native", arcname=".")
    def run(*args):
        return subprocess.check_output(args, stderr=subprocess.DEVNULL, timeout=30)
    cert, key = root/"cert", root/"recovery-secret"
    run("openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj",
        "/CN=synthetic-e2e", "-days", "1", "-keyout", str(key), "-out", str(cert))
    cipher = root/"sealed"/"recovery.cms"
    run("openssl", "cms", "-encrypt", "-binary", "-aes-256-cbc", "-in",
        str(root/"native.tar"), "-outform", "DER", "-recip", str(cert), "-out", str(cipher))
    for f in (key, cipher):
        f.chmod(0o600)
    rev = run("git", "-C", str(ROOT), "rev-parse", "HEAD").decode().strip()
    e = {"revision": rev, "old_id": "a"*64, "encrypted_sha256": offsite.sha(cipher),
         "native_tree_sha256": restore_snapshot.tree(bundle),
         "relay_logical_sha256": restore_snapshot.relay_hash(root/"native"/"relay.sqlite"),
         "workspaces": len(manifest["workspaces"]), "totals": manifest["totals"]}
    (root/"sealed"/"backup-evidence.json").write_bytes(offsite.json_bytes(e))
    signer = root/"signing-secret"
    run("ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", str(signer))
    signers = root/"signers"
    signers.write_text("velour-recovery "+signer.with_suffix(".pub").read_text())
    ident = offsite.publish(root/"sealed", root/"export", os.getgid(),
                            captured_at=offsite.utc().strftime("%Y-%m-%dT%H:%M:%SZ"),
                            uid=os.getuid())
    def fetch(request, limit, out):
        stream = io.BytesIO()
        offsite.serve(root/"export", request, stream, uid=os.getuid())
        assert len(stream.getvalue()) <= limit
        out.write(stream.getvalue())
    def send(request, limit, out, raw):
        offsite.acknowledge(root/"export", root/"acks", request.split()[1],
                            raw, signers, 86400, uid=os.getuid())
        out.write(b"ACK_ACCEPTED\n")
    options = dict(work_root=root/"work", pg_bin=a.pg_bin, pg_share=a.pg_share,
                   pg_lib=a.pg_lib, node=a.node, key=key, cert=cert)
    for _ in range(2):
        assert recover_once.recover(root/"recovery", fetch, send, ROOT, signer, **options) == ident
        raw = (root/"acks"/(ident+".json")).read_bytes()
        offsite.verify_receipt(root/"export", ident, raw, signers, 86400, uid=os.getuid())
        assert len(list((root/"work").glob("r-*"))) == 1
    assert raw == (root/"recovery"/ident/"signed-restore.json").read_bytes()
    print("FULL_SYNTHETIC_WORKER_RESTORE_ACK_PASS", json.dumps(e["totals"], sort_keys=True))


if __name__ == "__main__":
    main()
