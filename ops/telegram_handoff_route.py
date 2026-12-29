"""Review-only route selection and rollback plan for the Telegram handoff.

This module never edits authorized_keys, SSH configuration or permissions,
never opens a network connection, and never starts a subprocess. The root
operator must install a separately reviewed fixed entrypoint through an
approved channel. The existing legacy forced command is an exact immutable
input, not a command obtained from the SSH client.
"""
import hashlib
import re
from pathlib import PurePosixPath

from . import offsite, telegram_handoff as handoff

need=offsite.need
LEGACY=("/usr/bin/timeout","1850","/usr/bin/python3","-I","-B",
        "/opt/velour-offsite/offsite.py","serve","--root",
        "/opt/velour-offsite/export","--acks","/opt/velour-offsite/acks",
        "--signers","/opt/velour-offsite/allowed_signers","--max-age","86400")
SAFE_PATH=re.compile(r"/[A-Za-z0-9_./-]+\Z")
MAX_REQUEST=256


def path(value):
    need(isinstance(value,str) and SAFE_PATH.fullmatch(value),"Unsafe route path")
    p=PurePosixPath(value)
    need(str(p)==value and ".." not in p.parts and len(p.parts)>=4,
         "Unsafe route path")
    return value


def plan(config):
    """Render a reviewable explicit route, not a privilege-changing installer."""
    need(isinstance(config,dict) and set(config)=={
        "legacy_sha256","reader_uid","reader_gid","entrypoint",
        "serve_config","id","index_sha256","scope"},"Route configuration")
    need(isinstance(config["legacy_sha256"],str) and
         offsite.DIGEST.fullmatch(config["legacy_sha256"]),"Legacy digest")
    need(type(config["reader_uid"]) is int and config["reader_uid"]>0
         and type(config["reader_gid"]) is int and config["reader_gid"]>0,
         "Dedicated reader required")
    handoff.pin(config["id"],config["index_sha256"],config["scope"])
    entry,serve=map(path,(config["entrypoint"],config["serve_config"]))
    need(entry!=serve and not entry.startswith("/opt/velour-offsite/")
         and not serve.startswith("/opt/velour-offsite/"),
         "Separate route source/config required")
    return {"legacy_argv":list(LEGACY),
            "replacement_argv":["/usr/bin/timeout","1850","/usr/bin/python3","-I","-B",entry],
            "serve_config":serve,
            "legacy_sha256":config["legacy_sha256"],
            "reader_uid":config["reader_uid"],"reader_gid":config["reader_gid"],
            "id":config["id"],"index_sha256":config["index_sha256"],
            "scope":config["scope"],"rollback_argv":list(LEGACY),
            "access_change_authorized":False,"installed":False}


def select(config,request,*,uid,gid,legacy_digest):
    p=plan(config)
    need(uid==p["reader_uid"] and gid==p["reader_gid"],"Reader identity changed")
    need(legacy_digest==p["legacy_sha256"],"Legacy endpoint changed")
    need(isinstance(request,str) and len(request)<=MAX_REQUEST
         and "\x00" not in request,"Request bound")
    parts=request.split(" ")
    if parts[0]=="telegram-get":
        need(len(parts)==4 and parts[1:3]==[p["id"],p["index_sha256"]]
             and parts[3] in handoff.FILES,"Unapproved Telegram request")
        return {"route":"telegram","config":p["serve_config"]}
    # Keep exactly the legacy request grammar; no fallback from a malformed
    # Telegram request and no general-purpose shell/SFTP command.
    need(parts==["list"] or
         (len(parts)==3 and parts[0]=="get" and offsite.ID.fullmatch(parts[1])
          and parts[2] in offsite.FILES) or
         (len(parts)==2 and parts[0]=="ack" and offsite.ID.fullmatch(parts[1])),
         "Unapproved legacy request")
    return {"route":"legacy","argv":p["legacy_argv"]}

def dispatch(config, request, *, uid, gid, legacy_digest, read_config,
             read_grant, legacy, telegram, now):
    """Fixed executable dispatch, with injectable boundaries for neutral tests."""
    from . import telegram_handoff_operator as operator
    chosen=select(config,request,uid=uid,gid=gid,legacy_digest=legacy_digest)
    if chosen["route"]=="legacy":
        return legacy(chosen["argv"])
    raw=read_config(chosen["config"])
    c=operator.settings(raw)
    need(c["role"]=="serve" and c["uid"]==uid
         and all(c[k]==config[k] for k in ("id","index_sha256","scope")),
         "Route/serve pin mismatch")
    grant=read_grant(c["grant_file"])
    operator.authorization(raw,grant,"serve",uid,now)
    return telegram(raw,grant,request)
