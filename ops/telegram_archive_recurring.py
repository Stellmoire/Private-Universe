"""One recurring pass, disabled unless an exact protected activation is installed.

No provisioning, topic creation, token acquisition from another service,
retention, timer installation or implicit activation. The configured token
file must have been provisioned by an authorized host operator.
"""
import argparse
import datetime as dt
import os
from pathlib import Path

from . import offsite, telegram_archive as ta, telegram_archive_catalog as catalog

need=offsite.need
FORMAT="velour-telegram-recurring-v1"
MAX_WINDOW=dt.timedelta(days=30)


def timestamp(value):
    need(isinstance(value,str),"Invalid activation timestamp")
    parsed=dt.datetime.strptime(value,"%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc)
    need(parsed.strftime("%Y-%m-%dT%H:%M:%SZ")==value,"Noncanonical activation time")
    return parsed


def activation(raw,config_raw,seed_raw,scope,now):
    need(isinstance(raw,bytes) and 0<len(raw)<=offsite.MAX_META,"Invalid activation bound")
    grant=offsite.object_json(raw)
    need(isinstance(grant,dict) and set(grant)=={
        "format","scope","config_sha256","seed_sha256","accepted_seed","not_before","expires_at"}
        and grant["format"]==FORMAT and grant["scope"]==scope
        and grant["config_sha256"]==ta.digest(config_raw)
        and grant["seed_sha256"]==ta.digest(seed_raw),"Activation identity mismatch")
    seed,_=catalog.accepted_seed(seed_raw,scope)
    need(grant["accepted_seed"]==seed["id"],"Activation seed mismatch")
    begin,end=timestamp(grant["not_before"]),timestamp(grant["expires_at"])
    need(isinstance(now,dt.datetime) and now.tzinfo is not None
         and begin<=now<end and dt.timedelta(0)<end-begin<=MAX_WINDOW,
         "Activation expired or outside approved window")
    return grant


def run_once(c,config_raw,seed_raw,grant_raw,read_proof,transport_factory,*,
             uid=None,clock=offsite.utc):
    """One exact pass; selection, proof check and send share the same lock."""
    uid=os.getuid() if uid is None else uid
    # Prevent any caller from supplying a different scope or file identity
    # than the protected config digest approved by the operator.
    need(c==catalog.settings(config_raw,extra_paths=("token_file","activation_file")),
         "Parsed configuration mismatch")
    activation(grant_raw,config_raw,seed_raw,c["scope"],clock())
    with catalog.existing_lock(c["state_root"],uid,exclusive=True):
        result=catalog._plan_locked(c["source_root"],c["state_root"],c["signers"],
            seed_raw,c["scope"],read_proof,uid=uid,now=clock())
        if result["status"]!="READY":
            return result
        ident=result["id"]
        proof=read_proof(ident)
        need(proof is not None,"Selected proof disappeared")
        # No transport construction on idle, HOLD or expired activation.
        activation(grant_raw,config_raw,seed_raw,c["scope"],clock())
        transport=transport_factory()
        need(transport.scope==c["scope"],"Transport scope changed")
        receipt=ta._archive_locked(c["source_root"],c["state_root"],ident,proof,
                                   c["signers"],transport,uid=uid)
        return {"status":"ARCHIVED","reason":"REMOTE_BYTES_VERIFIED","id":ident,
                "telegram_restore":receipt["telegram_restore"]}


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--config",type=Path,required=True)
    a=p.parse_args()
    os.umask(0o077)
    try:
        raw=ta.protected_input(a.config,16384)
        c=catalog.settings(raw,extra_paths=("token_file","activation_file"))
        ta.protected_input(c["signers"],16384,0o022)
        seed=ta.protected_input(c["seed_acceptance"],4*offsite.MAX_META)
        grant=ta.protected_input(c["activation_file"],offsite.MAX_META)
        def transport():
            return ta.CloudTelegram(ta.protected_input(c["token_file"],256).decode("ascii").strip(),
                                    c["scope"])
        result=run_once(c,raw,seed,grant,catalog.proof_reader(c,os.getuid()),transport)
        print(offsite.json_bytes(result).decode(),end="")
        return 2 if result["status"]=="HOLD" else 0
    except Exception:
        print("TELEGRAM_RECURRING_HOLD; inspect protected journal; no automatic retry")
        return 2


if __name__=="__main__":
    raise SystemExit(main())
