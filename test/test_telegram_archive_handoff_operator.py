"""Neutral fixture grants and transport callbacks; never connect live."""
import datetime as dt
import io
import unittest
from unittest.mock import patch

from ops import offsite, telegram_archive as ta, telegram_handoff_operator as op


NOW=dt.datetime(2026,1,1,12,tzinfo=dt.timezone.utc)
STAMP=lambda x:x.strftime("%Y-%m-%dT%H:%M:%SZ")


class Operator(unittest.TestCase):
    def config(self,role):
        c={"role":role,"uid":0 if role=="publish" else 1234,
           "id":"snap-20260101T100000Z-"+"a"*12,"index_sha256":"a"*64,
           "scope":{"bot":123,"chat":-456,"thread":7},"grant_file":"/fixture/grant"}
        c.update({"publish":{"download_root":"/fixture/download","state_root":"/fixture/state",
                             "export":"/fixture/export","signers":"/fixture/signers","reader_gid":1234},
                  "serve":{"export":"/fixture/export"},
                  "pull":{"receive_root":"/fixture/receive","signers":"/fixture/signers",
                          "host":"fixture.invalid","user":"fixture-reader",
                          "known_hosts":"/fixture/known_hosts","identity":"/fixture/identity"}}[role])
        return c

    def grant(self,c,**changes):
        g={"format":op.FORMAT,"config_sha256":ta.digest(offsite.json_bytes(c)),
           "not_before":STAMP(NOW-dt.timedelta(minutes=1)),
           "expires_at":STAMP(NOW+dt.timedelta(minutes=10)),
           **{k:c[k] for k in ("role","uid","id","index_sha256","scope")}}
        g.update(changes)
        return offsite.json_bytes(g)

    def invoke(self,c,g=None,**kwargs):
        return op.dispatch(c["role"],offsite.json_bytes(c),
                           self.grant(c) if g is None else g,uid=c["uid"],
                           clock=kwargs.pop("clock",lambda:NOW),**kwargs)

    def test_exact_role_and_identity_before_operation(self):
        c=self.config("publish")
        with patch.object(op.handoff,"publish") as pub:
            self.assertEqual(self.invoke(c),"TELEGRAM_HANDOFF_PUBLISHED")
            pub.assert_called_once()
            for g in (self.grant(c,uid=1),self.grant(c,role="serve"),
                      self.grant(c,scope={**c["scope"],"thread":8}),
                      self.grant(c,index_sha256="b"*64)):
                with self.assertRaises(ValueError):self.invoke(c,g)
            with self.assertRaises(ValueError):
                op.dispatch("publish",offsite.json_bytes(c),self.grant(c),uid=1,clock=lambda:NOW)
            pub.assert_called_once()

    def test_expired_future_overlong_or_changed_config(self):
        c=self.config("serve")
        with patch.object(op.handoff,"serve") as serve:
            for g in (self.grant(c,expires_at=STAMP(NOW)),
                      self.grant(c,not_before=STAMP(NOW+dt.timedelta(seconds=1))),
                      self.grant(c,expires_at=STAMP(NOW+dt.timedelta(days=2)))):
                with self.assertRaises(ValueError):self.invoke(c,g,request="fixture",out=io.BytesIO())
            changed={**c,"export":"/fixture/other"}
            with self.assertRaises(ValueError):
                self.invoke(changed,self.grant(c),request="fixture",out=io.BytesIO())
            serve.assert_not_called()

    def test_serve_exact_pin_and_no_fallback(self):
        c=self.config("serve")
        out=io.BytesIO()
        with patch.object(op.handoff,"serve") as serve:
            self.invoke(c,request="fixture",out=out)
            args,kw=serve.call_args
            self.assertEqual(args[1:3],("fixture",out))
            self.assertEqual(kw,{"ident":c["id"],"index_sha":c["index_sha256"],
                                 "scope":c["scope"],"uid":0})
            with self.assertRaises(ValueError):self.invoke(c)
            serve.assert_called_once()

    def test_pull_transport_bound_and_expiry(self):
        c=self.config("pull")
        when=[NOW]
        calls=[]
        def fetcher(*args,**kw):
            calls.append((args,kw))
            when[0]+=dt.timedelta(seconds=60)
        def pull(root,i,d,s,signers,fetch,*,uid):
            self.assertEqual(uid,c["uid"])
            fetch("fixture first",10,io.BytesIO())
            fetch("fixture second",10,io.BytesIO())
        with patch.object(op.handoff,"pull",side_effect=pull):
            r=self.invoke(c,clock=lambda:when[0],fetcher=fetcher)
            self.assertIn("INDEPENDENT_RESTORE_REQUIRED",r)
        self.assertEqual([x[1]["timeout"] for x in calls],[600,540])
        self.assertEqual([x[0][:2] for x in calls],[(c["host"],c["user"])]*2)
        when[0]=NOW
        calls.clear()
        with patch.object(op.handoff,"pull",side_effect=pull):
            with self.assertRaises(ValueError):
                self.invoke(c,self.grant(c,expires_at=STAMP(NOW+dt.timedelta(seconds=60))),
                            clock=lambda:when[0],fetcher=fetcher)
        self.assertEqual(len(calls),1)

    def test_malformed_or_unsafe_config(self):
        c=self.config("pull")
        for changed in ({"user":"root"},{"host":"-bad"},{"uid":0},
                        {"identity":"relative"},{"known_hosts":"/fixture/receive/hosts"},
                        {"role":[]},{"unknown":True}):
            with self.assertRaises(ValueError):
                op.settings(offsite.json_bytes({**c,**changed}))
        with self.assertRaises(ValueError):
            op.settings(offsite.json_bytes({**self.config("publish"),"reader_gid":0}))


if __name__=="__main__":
    unittest.main()
