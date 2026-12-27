"""Synthetic-only exact-route and rollback review fixtures."""
import unittest
import datetime as dt
from unittest.mock import Mock
from ops import offsite, telegram_archive as ta, telegram_handoff_operator as op
from ops import telegram_handoff_route as r

class Route(unittest.TestCase):
    def setUp(self):
        self.c={"legacy_sha256":"a"*64,"reader_uid":1234,"reader_gid":1235,
                "entrypoint":"/fixture/route/entry.py","serve_config":"/fixture/route/serve.json",
                "id":"snap-20260101T100000Z-"+"b"*12,"index_sha256":"c"*64,
                "scope":{"bot":123,"chat":-456,"thread":7}}
    def choose(self,req,**kw):
        return r.select(self.c,req,**{"uid":1234,"gid":1235,"legacy_digest":"a"*64,**kw})
    def test_legacy_and_rollback_exact(self):
        p=r.plan(self.c)
        self.assertEqual(p["rollback_argv"],list(r.LEGACY))
        self.assertFalse(p["installed"])
        self.assertFalse(p["access_change_authorized"])
        for request in ("list","get "+self.c["id"]+" recovery.cms","ack "+self.c["id"]):
            self.assertEqual(self.choose(request),{"route":"legacy","argv":list(r.LEGACY)})
    def test_telegram_six_names_only(self):
        pre="telegram-get "+self.c["id"]+" "+self.c["index_sha256"]+" "
        for n in r.handoff.FILES:
            self.assertEqual(self.choose(pre+n),{"route":"telegram","config":self.c["serve_config"]})
        for req in (pre+"token",pre+"../recovery.cms",pre+"index.json extra",
                    pre.replace(self.c["index_sha256"],"d"*64)+"index.json",
                    "telegram-get", "sh", "sftp", "list; id","get "+self.c["id"]+" index.json"):
            with self.assertRaises(ValueError):self.choose(req)
    def test_identity_and_digest_hold(self):
        for kw in ({"uid":0},{"gid":0},{"legacy_digest":"b"*64}):
            with self.assertRaises(ValueError):self.choose("list",**kw)
    def test_dispatch_preserves_legacy_without_new_config(self):
        old=Mock(return_value="legacy")
        read=Mock(side_effect=AssertionError("unexpected new config"))
        new=Mock()
        self.assertEqual(r.dispatch(self.c,"list",uid=1234,gid=1235,
            legacy_digest="a"*64,read_config=read,read_grant=read,
            legacy=old,telegram=new,now=None),"legacy")
        old.assert_called_once_with(list(r.LEGACY))
        new.assert_not_called()

    def test_dispatch_exact_serve_grant_and_pin(self):
        c={"role":"serve","uid":1234,"id":self.c["id"],
           "index_sha256":self.c["index_sha256"],"scope":self.c["scope"],
           "grant_file":"/fixture/route/grant.json","export":"/fixture/export"}
        raw=offsite.json_bytes(c)
        now=dt.datetime(2026,1,1,12,tzinfo=dt.timezone.utc)
        grant=offsite.json_bytes({"format":op.FORMAT,"role":"serve","uid":1234,
             "id":c["id"],"scope":c["scope"],"index_sha256":c["index_sha256"],
             "config_sha256":ta.digest(raw),"not_before":"2026-01-01T11:00:00Z",
             "expires_at":"2026-01-01T13:00:00Z"})
        old=Mock();new=Mock()
        read=Mock(return_value=raw)
        request="telegram-get "+c["id"]+" "+c["index_sha256"]+" index.json"
        def call(when):
            return r.dispatch(self.c,request,uid=1234,gid=1235,legacy_digest="a"*64,
              read_config=read,read_grant=lambda p:grant,legacy=old,telegram=new,now=when)
        call(now)
        new.assert_called_once_with(raw,grant,request)
        old.assert_not_called()
        with self.assertRaises(ValueError):call(now+dt.timedelta(hours=2))
        read.return_value=offsite.json_bytes({**c,"index_sha256":"d"*64})
        with self.assertRaises(ValueError):call(now)
        new.assert_called_once()
        old.assert_not_called()

    def test_no_injected_paths(self):
        for v in ("/fixture/route/a;id","/fixture/route/../entry","/opt/velour-offsite/entry.py"):
            with self.assertRaises(ValueError):r.plan({**self.c,"entrypoint":v})

if __name__=="__main__":
    unittest.main()
