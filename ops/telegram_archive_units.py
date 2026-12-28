"""Render a disabled-by-default Telegram recurring service and timer.

No unit installation, activation creation, token access, network or filesystem
mutation. The worker's separate seed/activation checks remain authoritative.
"""
import argparse
import json
from pathlib import PurePosixPath
import re

SERVICE="velour-telegram-archive.service"
TIMER="velour-telegram-archive.timer"
PATH=re.compile(r"/[A-Za-z0-9_./-]+\Z")

def need(ok,msg):
    if not ok:
        raise ValueError(msg)

def path(value):
    need(isinstance(value,str) and PATH.fullmatch(value),"Unsafe unit path")
    p=PurePosixPath(value)
    need(str(p)==value and len(p.parts)>=4 and ".." not in p.parts,
         "Canonical narrow path required")
    return p

def overlap(a,b):
    return a==b or a in b.parents or b in a.parents

def render(config):
    keys={"source","config","state","activation","seed","interval_minutes"}
    need(isinstance(config,dict) and set(config)==keys,"Unit configuration")
    p={k:path(config[k]) for k in keys-{"interval_minutes"}}
    need(type(config["interval_minutes"]) is int and
         15<=config["interval_minutes"]<=1440,"Interval bound")
    need(all(not overlap(p["state"],p[k]) for k in p if k!="state"),
         "Writable state overlaps protected inputs")
    need(len({p["config"],p["activation"],p["seed"]})==3 and
         not any(overlap(p["source"],p[k]) for k in ("config","activation","seed")),
         "Distinct source and protected inputs")
    # Read-only source, token, ciphertext and proof trees. Existing root
    # archive identity is retained; no new user, groups or network privileges.
    # Root needs DAC read access for existing private ACK directories.
    # No CAP_DAC_OVERRIDE or filesystem write bypass is granted.
    service="\n".join([
        "[Unit]","Description=Velour scoped Telegram archive pass",
        "Wants=network-online.target","After=network-online.target",
        "ConditionPathExists="+str(p["activation"]),
        "ConditionPathExists="+str(p["seed"]),"",
        "[Service]","Type=oneshot","User=root","UMask=0077",
        "WorkingDirectory="+str(p["source"]),
        "Environment=PATH=/usr/bin:/bin","Environment=LANG=C.UTF-8",
        "ExecStart=/usr/bin/python3 -B -E -s -m ops.telegram_archive_recurring --config "+str(p["config"]),
        "TimeoutStartSec=150min","TimeoutStopSec=30s","KillMode=control-group",
        "Restart=no","Nice=15","CPUQuota=100%","MemoryHigh=512M","MemoryMax=1G",
        "TasksMax=32","IOWeight=20","NoNewPrivileges=yes","PrivateTmp=yes",
        "PrivateDevices=yes","ProtectSystem=strict","ProtectHome=yes",
        "ReadWritePaths="+str(p["state"]),
        "CapabilityBoundingSet=CAP_DAC_READ_SEARCH","AmbientCapabilities=",
        "ProtectKernelTunables=yes","ProtectKernelModules=yes",
        "ProtectControlGroups=yes","RestrictSUIDSGID=yes",
        "RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6","",
    ])
    timer="\n".join([
        "[Unit]","Description=Check for one independently verified Telegram archive","",
        "[Timer]","OnBootSec=15min",
        "OnUnitInactiveSec="+str(config["interval_minutes"])+"min",
        "AccuracySec=1min","Persistent=false","Unit="+SERVICE,"",
        "[Install]","WantedBy=timers.target","",
    ])
    return {"units":{SERVICE:service,TIMER:timer},
            "install_authorized":False,"enable_authorized":False,
            "seed_required":True,"activation_required":True,
            "live_acceptance_required":True}

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config",type=argparse.FileType("r"),required=True)
    a=parser.parse_args()
    try:
        raw=a.config.read(16385)
        need(len(raw)<=16384,"Configuration bound")
        print(json.dumps(render(json.loads(raw)),sort_keys=True))
    except (ValueError,TypeError,KeyError,OSError):
        print("UNIT_RENDER_HOLD")
        return 2
    return 0

if __name__=="__main__":
    raise SystemExit(main())
