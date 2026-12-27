"""Exact-grant operator for the separate Telegram handoff.

Source-only. No endpoint installation, SSH policy changes, permission changes,
credential provisioning, Telegram access, independent restore or scheduling.
An external authenticated, scoped route is a separately approved prerequisite.
"""
import argparse
import datetime as dt
import os
from pathlib import Path
import re
import sys

from . import offsite, telegram_archive as ta, telegram_handoff as handoff
from . import telegram_archive_recurring as recurring

need=offsite.need
FORMAT="velour-telegram-handoff-grant-v1"
ROLES={
    "publish": {"download_root","state_root","export","signers","reader_gid"},
    "serve": {"export"},
    "pull": {"receive_root","signers","host","user","known_hosts","identity"},
}
PATHS={"download_root","state_root","export","signers","receive_root","known_hosts","identity"}
COMMON={"role","uid","id","index_sha256","scope","grant_file"}
MAX_WINDOW=dt.timedelta(hours=24)
MAX_PULL_SECONDS=1800


def settings(raw):
    need(isinstance(raw,bytes) and 0<len(raw)<=16384,"Config bound")
    c=offsite.object_json(raw)
    need(isinstance(c,dict) and isinstance(c.get("role"),str)
         and c["role"] in ROLES and set(c)==COMMON|ROLES[c["role"]],
         "Configuration fields")
    handoff.pin(c["id"],c["index_sha256"],c["scope"])
    need(type(c["uid"]) is int and
         (c["uid"]==0 if c["role"]=="publish" else c["uid"]>0),
         "Operator identity")
    for k in (PATHS|{"grant_file"})&set(c):
        need(isinstance(c[k],str),"Path type")
        p=Path(c[k])
        need(p.is_absolute() and str(p)==c[k] and ".." not in p.parts,
             "Noncanonical operator path")
        c[k]=p
    if c["role"]=="publish":
        need(type(c["reader_gid"]) is int and c["reader_gid"]>0,
             "Dedicated reader group required")
        handoff.distinct(c["download_root"],c["state_root"],c["export"])
    elif c["role"]=="pull":
        need(isinstance(c["host"],str) and
             re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}",c["host"])
             and isinstance(c["user"],str) and c["user"]!="root" and
             re.fullmatch(r"[a-z_][a-z0-9_-]{0,31}",c["user"]),
             "Bounded remote identity required")
        handoff.distinct(c["receive_root"],c["known_hosts"],c["identity"],c["signers"])
    return c


def authorization(config_raw,grant_raw,role,uid,now):
    c=settings(config_raw)
    need(c["role"]==role and c["uid"]==uid,"Wrong operator or role")
    need(isinstance(grant_raw,bytes) and 0<len(grant_raw)<=offsite.MAX_META,
         "Grant bound")
    g=offsite.object_json(grant_raw)
    need(isinstance(g,dict) and set(g)=={"format","role","uid","config_sha256",
         "id","index_sha256","scope","not_before","expires_at"}
         and g["format"]==FORMAT and g["role"]==role and type(g["uid"]) is int
         and g["uid"]==uid and g["config_sha256"]==ta.digest(config_raw)
         and all(g[k]==c[k] for k in ("id","index_sha256","scope")),
         "Grant identity mismatch")
    begin,end=(recurring.timestamp(g[k]) for k in ("not_before","expires_at"))
    need(isinstance(now,dt.datetime) and now.tzinfo is not None
         and begin<=now<end and dt.timedelta(0)<end-begin<=MAX_WINDOW,
         "Grant outside approved window")
    return c,end


def dispatch(role,config_raw,grant_raw,*,uid,clock=offsite.utc,
             request=None,out=None,fetcher=offsite.ssh_fetch):
    """Call only after protected config/grant inputs are read.

    The caller must independently verify the route, source of retrieved
    bytes and execution environment. No output claims a fresh restore.
    """
    c,end=authorization(config_raw,grant_raw,role,uid,clock())
    pin=(c["id"],c["index_sha256"],c["scope"])
    if role=="serve":
        need(request is not None and out is not None,"Missing request/output")
        return handoff.serve(c["export"],request,out,ident=pin[0],
                             index_sha=pin[1],scope=pin[2],uid=0)
    need(request is None and out is None,"Unexpected request/output")
    if role=="publish":
        handoff.publish(c["download_root"],c["state_root"],c["export"],
                        *pin,c["signers"],c["reader_gid"],uid=0)
        return "TELEGRAM_HANDOFF_PUBLISHED"
    # Bound total pull time, not each of six transfers independently.
    deadline=min(end,clock()+dt.timedelta(seconds=MAX_PULL_SECONDS))
    def fetch(req,cap,stream):
        authorization(config_raw,grant_raw,role,uid,clock())
        remaining=(deadline-clock()).total_seconds()
        need(remaining>=1,"Pull time exhausted")
        fetcher(c["host"],c["user"],c["known_hosts"],c["identity"],
                req,cap,stream,timeout=min(MAX_PULL_SECONDS,remaining))
        need(clock()<deadline,"Pull time exhausted")
    handoff.pull(c["receive_root"],*pin,c["signers"],fetch,uid=uid)
    return "TELEGRAM_HANDOFF_BYTES_VERIFIED; INDEPENDENT_RESTORE_REQUIRED"


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("role",choices=tuple(ROLES))
    p.add_argument("--config",type=Path,required=True)
    a=p.parse_args()
    os.umask(0o077)
    try:
        # Root-owned protected inputs; no grant generation here.
        raw=ta.protected_input(a.config,16384)
        c=settings(raw)
        g=ta.protected_input(c["grant_file"],offsite.MAX_META)
        authorization(raw,g,a.role,os.geteuid(),offsite.utc())
        if "signers" in c:
            ta.protected_input(c["signers"],16384,0o022)
        if a.role in ("publish","serve"):
            from .release_evidence import protected_ancestors
            for k in ("export","download_root","state_root"):
                if k in c:
                    protected_ancestors(c[k])
        if a.role=="serve":
            dispatch(a.role,raw,g,uid=os.geteuid(),
                     request=os.environ.get("SSH_ORIGINAL_COMMAND",""),
                     out=sys.stdout.buffer)
        else:
            print(dispatch(a.role,raw,g,uid=os.geteuid()))
        return 0
    except Exception:
        print("TELEGRAM_HANDOFF_HOLD; inspect approved route and protected state",
              file=sys.stderr)
        return 2


if __name__=="__main__":
    raise SystemExit(main())
