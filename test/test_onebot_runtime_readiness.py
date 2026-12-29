"""Synthetic-only tests: no Docker daemon, real token, network or Telegram."""
import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts.check_onebot_runtime_readiness import MEDIA, STATE, evaluate, main

IMAGE = "a" * 64
NETWORK = "onebot-synthetic-private"
SOURCE = "/tmp/synthetic-tg-files-not-created"
TOKEN = "not-a-live-telegram-token"


def container(name, nets=(), env=(), mounts=(), user="10001:10001"):
    return {
        "Name": "/" + name, "Image": "sha256:" + IMAGE,
        "State": {"Running": True},
        "Config": {"User": user, "Env": list(env), "Cmd": []},
        "HostConfig": {
            "ReadonlyRootfs": True, "Privileged": False, "CapDrop": ["ALL"],
            "SecurityOpt": ["no-new-privileges:true"], "PortBindings": {},
        },
        "Mounts": list(mounts),
        "NetworkSettings": {"Networks": {key: {} for key in nets}},
    }


def bind(dest, source=SOURCE, writable=False):
    return {"Type": "bind", "Destination": dest, "Source": source, "RW": writable}


def valid():
    bot = container("velvet-bot-1", [NETWORK],
                    ["BOT_TOKEN=" + TOKEN, "VELVET_TELEGRAM_LOCAL_API_ENABLED=true"],
                    [bind(MEDIA)])
    relay = container("velour-storage-operator-relay-1",
                      [NETWORK, "synthetic-relay-front"],
                      ["STORAGE_BOT_TOKEN=" + TOKEN, "STORAGE_RELAY_TRANSPORT=local",
                       "STORAGE_MEDIA_ROOT=" + MEDIA],
                      [bind(MEDIA), bind("/relay", "/tmp/synthetic-journal", True)])
    api = container("velvet-telegram-bot-api-1",
                    [NETWORK, "synthetic-api-egress"],
                    ["TELEGRAM_API_ID=not-real", "TELEGRAM_API_HASH=not-real"],
                    [bind(MEDIA, writable=True),
                     bind(STATE, "/tmp/synthetic-tg-state", True)])
    api["Config"]["Cmd"] = [
        "--local", "--http-port=8081", "--dir=" + STATE, "--files-dir=" + MEDIA,
        "--temp-dir=" + STATE,
    ]
    archive = container("private-universe", ["synthetic-app"],
                        ["PORT=8780"], user="1000:1000")
    peers = ["velvet-bot-1", "velour-storage-operator-relay-1",
             "velvet-telegram-bot-api-1"]
    return {
        "containers": {"bot": bot, "relay": relay, "api": api, "archive": archive},
        "networks": {
            NETWORK: {"Name": NETWORK, "Internal": True,
                      "Containers": {str(i): {"Name": name}
                                     for i, name in enumerate(peers)}},
            "synthetic-relay-front": {"Internal": True, "Containers": {}},
            "synthetic-api-egress": {"Internal": False, "Containers": {}},
            "synthetic-app": {"Internal": False, "Containers": {}},
        },
    }


def inspect(snapshot):
    return evaluate(snapshot, network=NETWORK, approved_image_id=IMAGE,
                    bot_name="velvet-bot-1",
                    relay_name="velour-storage-operator-relay-1",
                    api_name="velvet-telegram-bot-api-1",
                    archive_name="private-universe")


class OneBotReadinessTests(unittest.TestCase):
    def test_correct_fake_runtime(self):
        self.assertEqual(inspect(valid()), [])

    def test_one_token_only(self):
        s = valid()
        s["containers"]["relay"]["Config"]["Env"][0] = "STORAGE_BOT_TOKEN=different"
        self.assertIn("SHARED_BOT_TOKEN_NOT_MATCHING", inspect(s))

    def test_both_local_flags(self):
        s = valid()
        s["containers"]["bot"]["Config"]["Env"][1] = "VELVET_TELEGRAM_LOCAL_API_ENABLED=false"
        self.assertIn("VELVET_BOT_NOT_LOCAL", inspect(s))
        s = valid()
        s["containers"]["relay"]["Config"]["Env"][1] = "STORAGE_RELAY_TRANSPORT=cloud"
        self.assertIn("VELOUR_RELAY_NOT_LOCAL", inspect(s))

    def test_exact_media_ro_and_state_isolation(self):
        s = valid()
        s["containers"]["bot"]["Mounts"][0]["RW"] = True
        self.assertIn("VELVET_MEDIA_BIND_NOT_RO", inspect(s))
        s = valid()
        s["containers"]["relay"]["Mounts"][0]["Source"] = "/tmp/wrong"
        self.assertIn("MEDIA_HOST_SOURCE_NOT_SHARED", inspect(s))
        s = valid()
        s["containers"]["bot"]["Mounts"].append(bind(STATE))
        self.assertIn("PRIVATE_API_STATE_EXPOSED", inspect(s))

    def test_network_isolation_and_no_direct_egress(self):
        s = valid()
        s["networks"][NETWORK]["Internal"] = False
        self.assertIn("SHARED_NETWORK_NOT_INTERNAL", inspect(s))
        s = valid()
        s["networks"][NETWORK]["Containers"]["4"] = {"Name": "unknown-peer"}
        self.assertIn("UNEXPECTED_API_NETWORK_PEERS", inspect(s))
        s = valid()
        s["networks"]["synthetic-relay-front"]["Internal"] = False
        self.assertIn("RELAY_HAS_DIRECT_EGRESS", inspect(s))

    def test_image_port_and_api_token_security(self):
        s = valid()
        s["containers"]["api"]["Image"] = "sha256:" + "b" * 64
        self.assertIn("BOT_API_IMMUTABLE_IMAGE_NOT_ACCEPTED", inspect(s))
        s = valid()
        s["containers"]["api"]["HostConfig"]["PortBindings"] = {
            "8081/tcp": [{"HostIp": "0.0.0.0", "HostPort": "8081"}]
        }
        self.assertIn("BOT_API_SECURITY_SETTINGS", inspect(s))
        s = valid()
        s["containers"]["api"]["Config"]["Env"].append("BOT_TOKEN=" + TOKEN)
        self.assertIn("BOT_API_CREDENTIAL_BOUNDARY", inspect(s))

    def test_api_egress_and_command_are_required(self):
        s = valid()
        s["networks"]["synthetic-api-egress"]["Internal"] = True
        self.assertIn("BOT_API_MISSING_SEPARATE_EGRESS", inspect(s))
        s = valid()
        s["containers"]["api"]["Config"]["Cmd"].remove("--local")
        self.assertIn("BOT_API_COMMAND_NOT_ACCEPTED", inspect(s))

    def test_relay_must_not_publish_any_port(self):
        s = valid()
        s["containers"]["relay"]["HostConfig"]["PortBindings"] = {
            "8082/tcp": [{"HostIp": "0.0.0.0", "HostPort": "8082"}]
        }
        self.assertIn("RELAY_SECURITY_SETTINGS", inspect(s))

    def test_archive_has_no_access_or_token(self):
        s = valid()
        s["containers"]["archive"]["NetworkSettings"]["Networks"][NETWORK] = {}
        self.assertIn("ARCHIVE_IN_API_NETWORK", inspect(s))
        s = valid()
        s["containers"]["archive"]["Config"]["Env"].append("BOT_TOKEN=" + TOKEN)
        self.assertIn("ARCHIVE_EXPOSES_BOT_TOKEN", inspect(s))

    def test_reject_host_root_and_nested_private_state(self):
        s = valid()
        for key in ("api", "bot", "relay"):
            s["containers"][key]["Mounts"][0]["Source"] = "/"
        self.assertIn("BOT_API_MEDIA_BIND_NOT_RW", inspect(s))
        s = valid()
        s["containers"]["api"]["Mounts"][1]["Source"] = (
            SOURCE + "/private-tdlib-state"
        )
        self.assertIn("BOT_API_STATE_BIND_NOT_ISOLATED", inspect(s))

    def test_reject_hidden_alias_mounts_of_media_or_state(self):
        s = valid()
        s["containers"]["archive"]["Mounts"].append(
            bind("/anywhere", source=SOURCE)
        )
        self.assertIn("ARCHIVE_MEDIA_BIND_EXPOSED", inspect(s))
        s = valid()
        s["containers"]["bot"]["Mounts"].append(
            bind("/another-path", source="/tmp/synthetic-tg-state")
        )
        self.assertIn("PRIVATE_API_STATE_EXPOSED", inspect(s))

    def test_snapshot_missing_fails_closed(self):
        s = valid()
        del s["containers"]["api"]["Config"]
        self.assertIn("INSPECT_SNAPSHOT_INCOMPLETE", inspect(s))

    def test_fixture_mode_does_not_touch_docker_or_disclose_token(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "fake.json"
            args = ["--fixture", str(p), "--network", NETWORK,
                    "--approved-image-id", IMAGE]
            for bad in (False, True):
                s = valid()
                if bad:
                    s["containers"]["api"]["Image"] = "sha256:" + "b" * 64
                p.write_text(json.dumps(s))
                output = io.StringIO()
                with patch("scripts.check_onebot_runtime_readiness.subprocess.run",
                           side_effect=AssertionError("unexpected Docker access")):
                    with contextlib.redirect_stdout(output):
                        code = main(args)
                self.assertEqual(code, 2 if bad else 0)
                self.assertIn("ONE_BOT_RUNTIME_READINESS_HOLD" if bad
                              else "ONE_BOT_RUNTIME_STRUCTURE_PASS",
                              output.getvalue())
                self.assertNotIn(TOKEN, output.getvalue())


if __name__ == "__main__":
    unittest.main()
