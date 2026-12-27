import unittest
from ops import telegram_archive_units as units

class ArchiveUnits(unittest.TestCase):
    def setUp(self):
        self.c={"source":"/fixture/reviewed/source",
                "config":"/fixture/private/config.json",
                "state":"/fixture/private/state",
                "activation":"/fixture/private/activation.json",
                "seed":"/fixture/private/seed.json","interval_minutes":30}
    def test_inactive_plan_and_isolation(self):
        r=units.render(self.c)
        self.assertFalse(r["install_authorized"])
        self.assertFalse(r["enable_authorized"])
        self.assertTrue(r["seed_required"])
        self.assertTrue(r["activation_required"])
        self.assertTrue(r["live_acceptance_required"])
        s=r["units"][units.SERVICE]
        self.assertIn("ConditionPathExists="+self.c["seed"],s)
        self.assertIn("ConditionPathExists="+self.c["activation"],s)
        self.assertIn("ReadWritePaths="+self.c["state"],s)
        self.assertIn("ProtectSystem=strict",s)
        self.assertIn("Restart=no",s)
        self.assertIn("CapabilityBoundingSet=CAP_DAC_READ_SEARCH",s)
        self.assertNotIn("CAP_DAC_OVERRIDE",s)
        self.assertIn("TimeoutStartSec=150min",s)
        self.assertNotIn("ExecStartPre=",s)
        self.assertNotIn("ExecStop=",s)
        t=r["units"][units.TIMER]
        self.assertIn("OnUnitInactiveSec=30min",t)
        self.assertIn("Persistent=false",t)
        self.assertNotIn("OnCalendar",t)
    def test_bounds_and_paths(self):
        for k,v in (("interval_minutes",0),("interval_minutes",True),
                    ("interval_minutes",1441),("state","/"),
                    ("config","/fixture/private/state/config.json"),
                    ("config","/fixture/private/a;id"),
                    ("activation","/fixture/reviewed/source/grant"),
                    ("seed",self.c["activation"])):
            with self.subTest(k=k,v=v),self.assertRaises(ValueError):
                units.render({**self.c,k:v})
    def test_no_extra_configuration(self):
        with self.assertRaises(ValueError):
            units.render({**self.c,"token":"not-a-real-token"})

if __name__=="__main__":
    unittest.main()
