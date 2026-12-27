"""Render reviewable systemd units; never install, enable, or contact a host.

Run as the operator against a private JSON configuration, not remote manifests.
Values are constrained to literal systemd tokens, not interpolated shell code.
"""
import argparse
import ipaddress
import json
from pathlib import PurePosixPath
import re
import sys

PATH_KEYS = ("ops", "root", "work-root", "source", "pg-bin", "pg-share", "node",
             "key", "cert", "known-hosts", "identity", "signing-key")
USER = re.compile(r"[a-z_][a-z0-9_-]{0,31}\Z")
PATH = re.compile(r"/[A-Za-z0-9_./-]+\Z")
UNIT = "velour-offsite-recovery.service"


def need(ok, msg):
    if not ok:
        raise ValueError(msg)


def absolute(value):
    need(isinstance(value, str) and PATH.fullmatch(value), "Unsafe unit path")
    p = PurePosixPath(value)
    need(p.is_absolute() and len(p.parts) >= 3 and ".." not in p.parts
         and str(p) == value, "Noncanonical or broad unit path")
    return p


def render(config):
    required = (set(PATH_KEYS)-{"source"}) | {"account", "host", "user"}
    need(isinstance(config, dict) and required <= set(config) <= required | {"source", "source-map", "pg-lib"}
         and (("source" in config) != ("source-map" in config)),
         "Invalid unit configuration fields")
    for k in ("account", "user"):
        need(isinstance(config[k], str) and USER.fullmatch(config[k])
             and config[k] not in {"root", "nobody"}, "Dedicated non-root account required")
    host = config["host"]
    need(isinstance(host, str) and str(ipaddress.IPv4Address(host)) == host,
         "Require the pinned numeric IPv4 endpoint")
    paths = {k: absolute(config[k]) for k in (*PATH_KEYS, "source-map", "pg-lib") if k in config}
    writable = [paths["root"], paths["work-root"]]
    need(all(len(p.parts) >= 4 for p in writable), "Writable path is too broad")
    def overlap(a, b):
        return a == b or a in b.parents or b in a.parents
    need(not overlap(*writable), "Recovery and restore roots overlap")
    for k, v in paths.items():
        if k not in ("root", "work-root"):
            need(all(not overlap(v, p) for p in writable), "Executable/key path overlaps writable state")
    args = ["/usr/bin/python3", "-B", "-E", "-s", str(paths["ops"]/"recover_once.py")]
    for k in (*PATH_KEYS, "source-map", "pg-lib"):
        if k != "ops" and k in paths:
            args += ["--"+k, str(paths[k])]
    args += ["--host", host, "--user", config["user"], "--max-age", "86400"]
    service = "\n".join([
        "[Unit]", "Description=Velour independent offsite recovery",
        "Wants=network-online.target", "After=network-online.target", "",
        "[Service]", "Type=oneshot", "User="+config["account"], "UMask=0077",
        "WorkingDirectory="+str(paths["ops"]), "Environment=PATH=/usr/bin:/bin",
        "Environment=LANG=C.UTF-8", "ExecStart="+" ".join(args),
        "TimeoutStartSec=45min", "TimeoutStopSec=120s", "KillMode=control-group",
        "Nice=10", "CPUQuota=100%", "MemoryHigh=1G", "MemoryMax=2G",
        "TasksMax=128", "IOWeight=20", "NoNewPrivileges=yes", "PrivateTmp=yes",
        "PrivateDevices=yes", "ProtectSystem=strict", "ProtectHome=read-only",
        "ReadWritePaths="+" ".join(map(str, writable)), "CapabilityBoundingSet=",
        "AmbientCapabilities=", "ProtectKernelTunables=yes", "ProtectKernelModules=yes",
        "ProtectControlGroups=yes", "RestrictSUIDSGID=yes",
        "RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6",
        "IPAddressDeny=any", "IPAddressAllow="+host+"/32", "",
    ])
    timer = "\n".join([
        "[Unit]", "Description=Poll for fresh Velour recovery points", "",
        "[Timer]", "OnBootSec=2min", "OnUnitInactiveSec=2min", "AccuracySec=5s",
        "Unit="+UNIT, "", "[Install]", "WantedBy=timers.target", "",
    ])
    return {UNIT: service, "velour-offsite-recovery.timer": timer}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--config", type=argparse.FileType("r"), required=True)
    a = p.parse_args()
    try:
        raw = a.config.read(16385)
        need(len(raw) <= 16384, "Oversized unit configuration")
        print(json.dumps(render(json.loads(raw)), sort_keys=True))
    except (ValueError, OSError, TypeError, KeyError):
        p.exit(2, "RECOVERY_UNIT_RENDER_HOLD\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
