"""Pure bounded scheduling policy for the reviewed Telegram archive operator.

Planning does not grant transport access or send anything. Live scheduler
activation requires a separate protected acceptance from a real Telegram restore.
"""
import datetime as dt

from . import offsite, telegram_archive

need = offsite.need
MAX_ITEMS = 4096
MAX_AGE = 7 * 86400


def capture_time(ident):
    need(isinstance(ident,str) and offsite.ID.fullmatch(ident), "Invalid snapshot identifier")
    return dt.datetime.strptime(ident[5:21], "%Y%m%dT%H%M%SZ").replace(tzinfo=dt.timezone.utc)


def select_next(snapshots, states, signed_candidates, *, accepted_seed, scope,
                now, max_age=MAX_AGE):
    """Select at most one exact snapshot after a separately accepted seed.

    Inputs are observations from the trusted local archive/source catalog;
    signed_candidates must contain *verified* signatures, not mere presence
    of ACK files. 'VERIFIED' is meaningful only after the caller validates the
    corresponding durable receipt and index. No approval or I/O is performed.
    """
    need(telegram_archive.scope_valid(scope) and isinstance(now,dt.datetime)
         and now.tzinfo is not None and type(max_age) is int and 0<max_age<=MAX_AGE,
         "Invalid scheduling policy")
    need(isinstance(snapshots,list) and isinstance(states,dict)
         and isinstance(signed_candidates,list) and len(snapshots)<=MAX_ITEMS
         and len(states)<=MAX_ITEMS and len(signed_candidates)<=MAX_ITEMS,
         "Archive queue exceeds bound")
    for ident in [*snapshots,*states,*signed_candidates,accepted_seed]:
        capture_time(ident)
    need(len(set(snapshots))==len(snapshots)
         and len(set(signed_candidates))==len(signed_candidates)
         and set(signed_candidates)<=set(snapshots),"Ambiguous snapshot catalog")
    seed_time=capture_time(accepted_seed)
    need(seed_time<=now, "Future acceptance")
    need(accepted_seed in states and states[accepted_seed]=={"phase":"VERIFIED","scope":scope},
         "Accepted seed receipt missing")
    for ident,state in states.items():
        need(isinstance(state,dict) and set(state)=={"phase","scope"}
             and state["scope"]==scope, "Archive state scope mismatch")
        if state["phase"]!="VERIFIED":
            return {"status":"HOLD","reason":"UNRECONCILED_SEND","id":ident}
    candidates=[]
    for ident in snapshots:
        when=capture_time(ident)
        need(when<=now,"Future snapshot")
        # A same-second distinct capture cannot be safely ordered behind the
        # accepted seed merely by its digest. Require explicit reconciliation.
        if when==seed_time and ident!=accepted_seed and ident not in states:
            return {"status":"HOLD","reason":"AMBIGUOUS_SEED_TIME","id":ident}
        if when>seed_time and ident not in states:
            candidates.append((when,ident))
    if not candidates:
        return {"status":"IDLE","reason":"NO_NEW_SNAPSHOT","id":None}
    candidates.sort()
    when,ident=candidates[0]
    if len(candidates)>1 and candidates[1][0]==when:
        return {"status":"HOLD","reason":"AMBIGUOUS_CAPTURE_TIME","id":ident}
    if (now-when).total_seconds()>max_age:
        return {"status":"HOLD","reason":"STALE_UNARCHIVED_SNAPSHOT","id":ident}
    if ident not in signed_candidates:
        return {"status":"IDLE","reason":"INDEPENDENT_PROOF_PENDING","id":ident}
    # The actual uploader must again verify the proof and protected journal
    # inside its existing lock, and must never manufacture owner approval.
    return {"status":"READY","reason":"SIGNED_CANDIDATE","id":ident}
