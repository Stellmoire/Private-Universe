import datetime as dt
import unittest

from ops import telegram_archive_queue as q


class Queue(unittest.TestCase):
    def setUp(self):
        self.scope={"bot":12345,"chat":-10012345,"thread":42}
        self.seed="snap-20260101T000000Z-"+"a"*12
        self.new="snap-20260101T010000Z-"+"b"*12
        self.later="snap-20260101T020000Z-"+"c"*12
        self.old="snap-20251231T230000Z-"+"d"*12
        self.now=dt.datetime(2026,1,1,3,tzinfo=dt.timezone.utc)
        self.states={self.seed:{"phase":"VERIFIED","scope":self.scope}}

    def plan(self, snapshots=None, states=None, signed=None, **kw):
        return q.select_next([self.seed,self.new,self.later] if snapshots is None else snapshots,
            self.states if states is None else states,
            [self.new,self.later] if signed is None else signed, accepted_seed=self.seed,
            scope=self.scope,now=self.now,**kw)

    def test_one_oldest_signed_candidate(self):
        self.assertEqual(self.plan(),{"status":"READY","reason":"SIGNED_CANDIDATE","id":self.new})
        states={**self.states,self.new:{"phase":"VERIFIED","scope":self.scope}}
        self.assertEqual(self.plan(states=states)["id"],self.later)

    def test_no_archive_before_seed_or_repeat(self):
        self.assertEqual(self.plan([self.old,self.seed],signed=[])["status"],"IDLE")
        states={**self.states,self.new:{"phase":"VERIFIED","scope":self.scope},
                self.later:{"phase":"VERIFIED","scope":self.scope}}
        self.assertEqual(self.plan(states=states)["reason"],"NO_NEW_SNAPSHOT")

    def test_missing_signature_does_not_skip_earlier_snapshot(self):
        self.assertEqual(self.plan(signed=[self.later]),{"status":"IDLE",
            "reason":"INDEPENDENT_PROOF_PENDING","id":self.new})

    def test_ambiguous_send_blocks_everything(self):
        states={**self.states,self.new:{"phase":"SEND_INTENT","scope":self.scope}}
        self.assertEqual(self.plan(states=states)["reason"],"UNRECONCILED_SEND")

    def test_missing_seed_or_foreign_state_rejected(self):
        with self.assertRaises(ValueError):
            self.plan(states={})
        with self.assertRaises(ValueError):
            self.plan(states={**self.states,self.new:{"phase":"VERIFIED",
                "scope":{**self.scope,"thread":43}}})

    def test_stale_candidate_requires_reconciliation(self):
        self.assertEqual(self.plan(max_age=60)["reason"],"STALE_UNARCHIVED_SNAPSHOT")

    def test_same_second_and_future(self):
        duplicate="snap-20260101T000000Z-"+"e"*12
        self.assertEqual(self.plan([self.seed,duplicate],signed=[])["reason"],"AMBIGUOUS_SEED_TIME")
        equal="snap-20260101T010000Z-"+"f"*12
        self.assertEqual(self.plan([self.seed,self.new,equal],signed=[self.new,equal])["reason"],
                         "AMBIGUOUS_CAPTURE_TIME")
        with self.assertRaises(ValueError):
            self.plan(["snap-20260102T000000Z-"+"f"*12],signed=[])

    def test_invalid_or_duplicate_catalog(self):
        for snapshots,signed in [([self.new,self.new],[]),([self.new], [self.later]),
                                 (["../fixture"],[]),([self.new],[self.new,self.new])]:
            with self.assertRaises(ValueError):
                self.plan(snapshots,signed=signed)


if __name__=="__main__":
    unittest.main()
