"""Fixed forced-command entry; no shell, key handling or installation."""
import os
from pathlib import Path
import stat
import sys

# For direct invocation with python -I: trust only the root-owned source
# tree containing this script. No user-controlled import path.
here=Path(__file__).absolute()
for item in (here,*here.parents):
    s=item.lstat()
    if s.st_uid!=0 or s.st_mode&0o022 or (
        not stat.S_ISREG(s.st_mode) if item==here else not stat.S_ISDIR(s.st_mode)
    ):
        raise SystemExit(2)
sys.path.insert(0,str(here.parent.parent))

from ops import offsite, telegram_archive as ta
from ops import telegram_handoff_route as route
from ops import telegram_handoff_operator as operator

def main():
    try:
        # Fixed adjacent configuration, not a path supplied by SSH.
        need=offsite.need
        need(len(sys.argv)==1 and os.geteuid()!=0,"Dedicated reader required")
        raw=ta.protected_input(here.parent.parent/"route.json",16384)
        c=offsite.object_json(raw)
        need(c["entrypoint"]==str(here),"Entrypoint identity mismatch")
        legacy=Path(route.LEGACY[5])
        ta.protected_input(legacy,1024*1024,0o022)
        digest=offsite.sha(legacy)
        request=os.environ.get("SSH_ORIGINAL_COMMAND","")
        def old(argv):
            # The fixed legacy CLI reads SSH_ORIGINAL_COMMAND. Preserve that
            # one input and use a clean, fixed environment.
            os.execve(argv[0],argv,{"PATH":"/usr/bin:/bin","LANG":"C.UTF-8",
                                     "SSH_ORIGINAL_COMMAND":request})
        def new(raw,grant,request):
            operator.dispatch("serve",raw,grant,uid=os.geteuid(),
                              request=request,out=sys.stdout.buffer)
        route.dispatch(c,request,uid=os.geteuid(),gid=os.getegid(),
                       legacy_digest=digest,
                       read_config=lambda p:ta.protected_input(Path(p),16384),
                       read_grant=lambda p:ta.protected_input(Path(p),offsite.MAX_META),
                       legacy=old,telegram=new,now=offsite.utc())
        return 0
    except Exception:
        print("VELOUR_ROUTE_HOLD",file=sys.stderr)
        return 2

if __name__=="__main__":
    raise SystemExit(main())
