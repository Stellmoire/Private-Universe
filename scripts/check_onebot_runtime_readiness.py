#!/usr/bin/env python3
"""Read-only, fail-closed structural audit of ONE shared Telegram Local Bot API.

This checks Docker metadata only. It never authenticates, sends, downloads,
logs out, restarts or creates containers. PASS is not live Telegram acceptance.
All failure messages are fixed codes, with no token/inspect JSON in output.
"""
from __future__ import annotations

import argparse
import hmac
import json
import re
import subprocess
from pathlib import Path, PurePosixPath
from typing import Any

MEDIA = "/var/lib/velvet-telegram-files"
STATE = "/var/lib/velvet-telegram-state"
USER = "10001:10001"
IMAGE_ID = re.compile(r"(?:sha256:)?([a-f0-9]{64})\Z")
BOT_TOKEN_NAMES = frozenset({"BOT_TOKEN", "STORAGE_BOT_TOKEN", "TELEGRAM_BOT_TOKEN", "VELVET_BOT_TOKEN"})


def _environment(container: dict[str, Any]) -> dict[str, str]:
    result: dict[str, str] = {}
    for entry in container["Config"]["Env"]:
        if not isinstance(entry, str) or "=" not in entry:
            raise ValueError("invalid environment")
        key, value = entry.split("=", 1)
        if key in result:
            raise ValueError("duplicate environment key")
        result[key] = value
    return result


def _mount(container: dict[str, Any], destination: str) -> dict[str, Any] | None:
    mounts = [m for m in container["Mounts"] if m.get("Destination") == destination]
    return mounts[0] if len(mounts) == 1 else None


def _safe_host_source(value: object) -> bool:
    if not isinstance(value, str) or not value.startswith("/"):
        return False
    path = PurePosixPath(value)
    # Never accept mounting the host root or a system top-level directory.
    return len(path.parts) >= 3 and path.as_posix() == value and ".." not in path.parts


def _overlaps(one: object, other: object) -> bool:
    if not _safe_host_source(one) or not _safe_host_source(other):
        return False
    a, b = PurePosixPath(one), PurePosixPath(other)
    return a.is_relative_to(b) or b.is_relative_to(a)


def _networks(container: dict[str, Any]) -> set[str]:
    return set(container["NetworkSettings"]["Networks"])


def _running(container: dict[str, Any]) -> bool:
    return container["State"].get("Running") is True


def evaluate(
    snapshot: dict[str, Any], *, network: str, approved_image_id: str,
    bot_name: str, relay_name: str, api_name: str, archive_name: str,
) -> list[str]:
    """Return safe fixed reason codes, never a secret or diagnostic payload."""
    findings: list[str] = []

    def fail_if(test: bool, code: str) -> None:
        if test:
            findings.append(code)

    try:
        containers = snapshot["containers"]
        nets = snapshot["networks"]
        bot, relay, api, archive = (containers[k] for k in ("bot", "relay", "api", "archive"))
        for item, name in ((bot, bot_name), (relay, relay_name), (api, api_name),
                           (archive, archive_name)):
            fail_if(item["Name"].lstrip("/") != name, "CONTAINER_IDENTITY_MISMATCH")
            fail_if(not _running(item), "REQUIRED_CONTAINER_NOT_RUNNING")
        b_env = _environment(bot)
        r_env = _environment(relay)
        a_env = _environment(api)
        app_env = _environment(archive)
        main_token = b_env.get("BOT_TOKEN", "")
        relay_token = r_env.get("STORAGE_BOT_TOKEN", "")
        fail_if(not main_token or not relay_token or not hmac.compare_digest(
            main_token, relay_token), "SHARED_BOT_TOKEN_NOT_MATCHING")
        fail_if(b_env.get("VELVET_TELEGRAM_LOCAL_API_ENABLED", "").lower() not in
                {"true", "1", "yes", "on"}, "VELVET_BOT_NOT_LOCAL")
        fail_if(r_env.get("STORAGE_RELAY_TRANSPORT") != "local" or
                r_env.get("STORAGE_MEDIA_ROOT") != MEDIA, "VELOUR_RELAY_NOT_LOCAL")
        fail_if(bool(BOT_TOKEN_NAMES.intersection(a_env)) or
                not {"TELEGRAM_API_ID", "TELEGRAM_API_HASH"}.issubset(a_env),
                "BOT_API_CREDENTIAL_BOUNDARY")
        fail_if(bool(BOT_TOKEN_NAMES.intersection(app_env)),
                "ARCHIVE_EXPOSES_BOT_TOKEN")

        flags = api["Config"]["Cmd"] or []
        fail_if(not isinstance(flags, list) or not all(isinstance(s, str) for s in flags) or
                "--local" not in flags or "--files-dir=" + MEDIA not in flags or
                "--dir=" + STATE not in flags or "--http-port=8081" not in flags,
                "BOT_API_COMMAND_NOT_ACCEPTED")
        match = IMAGE_ID.fullmatch(approved_image_id)
        fail_if(not match or api["Image"] != "sha256:" + (match.group(1) if match else ""),
                "BOT_API_IMMUTABLE_IMAGE_NOT_ACCEPTED")
        host = api["HostConfig"]
        fail_if(api["Config"]["User"] != USER or
                not host.get("ReadonlyRootfs") or host.get("Privileged") or
                "ALL" not in (host.get("CapDrop") or []) or
                "no-new-privileges:true" not in (host.get("SecurityOpt") or []) or
                bool(host.get("PortBindings")), "BOT_API_SECURITY_SETTINGS")
        fail_if(bot["Config"]["User"] != USER or
                relay["Config"]["User"] != USER, "CLIENT_UID_NOT_MATCHING")
        fail_if(not relay["HostConfig"].get("ReadonlyRootfs") or
                "ALL" not in (relay["HostConfig"].get("CapDrop") or []) or
                bool(relay["HostConfig"].get("PortBindings")),
                "RELAY_SECURITY_SETTINGS")

        binds = []
        for container, writable, code in (
            (api, True, "BOT_API_MEDIA_BIND_NOT_RW"),
            (bot, False, "VELVET_MEDIA_BIND_NOT_RO"),
            (relay, False, "VELOUR_MEDIA_BIND_NOT_RO"),
        ):
            m = _mount(container, MEDIA)
            source = m.get("Source") if m else None
            if (not m or m.get("Type") != "bind" or m.get("RW") is not writable
                    or not _safe_host_source(source)):
                findings.append(code)
            else:
                binds.append(source)
        fail_if(len(binds) != 3 or len(set(binds)) != 1,
                "MEDIA_HOST_SOURCE_NOT_SHARED")
        private_state = _mount(api, STATE)
        state_source = private_state.get("Source") if private_state else None
        media_source = binds[0] if len(binds) == 3 and len(set(binds)) == 1 else None
        fail_if(not private_state or private_state.get("Type") != "bind" or
                private_state.get("RW") is not True or
                not _safe_host_source(state_source) or
                _overlaps(state_source, media_source), "BOT_API_STATE_BIND_NOT_ISOLATED")
        fail_if(any(_mount(container, STATE) for container in (bot, relay, archive))
                or any(_overlaps(m.get("Source"), state_source)
                       for container in (bot, relay, archive)
                       for m in container["Mounts"]),
                "PRIVATE_API_STATE_EXPOSED")
        fail_if(_mount(archive, MEDIA) is not None or any(
            _overlaps(m.get("Source"), media_source) for m in archive["Mounts"]
        ), "ARCHIVE_MEDIA_BIND_EXPOSED")

        fail_if(network not in nets or nets.get(network, {}).get("Internal") is not True,
                "SHARED_NETWORK_NOT_INTERNAL")
        required = {bot_name, relay_name, api_name}
        for item in (bot, relay, api):
            fail_if(network not in _networks(item),
                    "SHARED_NETWORK_MISSING_CLIENT")
        fail_if(network in _networks(archive), "ARCHIVE_IN_API_NETWORK")
        peers = {v["Name"] for v in nets[network]["Containers"].values()}
        fail_if(peers != required, "UNEXPECTED_API_NETWORK_PEERS")
        for n in _networks(relay):
            fail_if(n not in nets or nets[n].get("Internal") is not True,
                    "RELAY_HAS_DIRECT_EGRESS")
        fail_if(not any(n != network and n in nets and
                        nets[n].get("Internal") is False for n in _networks(api)),
                "BOT_API_MISSING_SEPARATE_EGRESS")
    except (KeyError, TypeError, ValueError, AttributeError, IndexError):
        findings.append("INSPECT_SNAPSHOT_INCOMPLETE")
    return sorted(set(findings))


def _docker_json(*args: str) -> Any:
    # Docker can reveal secrets in stdout. Parse in memory; never echo bytes.
    completed = subprocess.run(
        ["docker", *args], stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL, check=False, timeout=15,
    )
    if completed.returncode:
        raise RuntimeError("inspect unavailable")
    return json.loads(completed.stdout)


def inspect_live(bot: str, relay: str, api: str, archive: str) -> dict[str, Any]:
    objects = _docker_json("inspect", bot, relay, api, archive)
    if not isinstance(objects, list) or len(objects) != 4:
        raise RuntimeError("invalid inspect response")
    names = {item["Name"].lstrip("/"): item for item in objects}
    containers = {
        "bot": names[bot], "relay": names[relay],
        "api": names[api], "archive": names[archive],
    }
    # Inspect only the networks occupied by the three approved clients.
    network_names = set().union(*(_networks(obj) for obj in
                                  (containers["bot"], containers["relay"],
                                   containers["api"])))
    networks = _docker_json("network", "inspect", *sorted(network_names))
    return {"containers": containers, "networks": {n["Name"]: n for n in networks}}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--live", action="store_true", help="explicit read-only Docker inspect")
    source.add_argument("--fixture", type=Path, help="synthetic JSON, no Docker access")
    parser.add_argument("--network", required=True, help="reviewed private Docker network name")
    parser.add_argument("--approved-image-id", required=True,
                        help="reviewed immutable sha256 image ID")
    parser.add_argument("--bot-container", default="velvet-bot-1")
    parser.add_argument("--relay-container", default="velour-storage-operator-relay-1")
    parser.add_argument("--api-container", default="velvet-telegram-bot-api-1")
    parser.add_argument("--archive-container", default="private-universe")
    args = parser.parse_args(argv)
    if not IMAGE_ID.fullmatch(args.approved_image_id):
        print("ONE_BOT_RUNTIME_READINESS_HOLD INVALID_IMAGE_ID")
        return 2
    try:
        if args.fixture:
            snapshot = json.loads(args.fixture.read_text())
        else:
            snapshot = inspect_live(args.bot_container, args.relay_container,
                                    args.api_container, args.archive_container)
        findings = evaluate(snapshot, network=args.network,
                            approved_image_id=args.approved_image_id,
                            bot_name=args.bot_container,
                            relay_name=args.relay_container,
                            api_name=args.api_container,
                            archive_name=args.archive_container)
    except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired, KeyError):
        findings = ["INSPECT_UNAVAILABLE"]
    if findings:
        for code in sorted(set(findings)):
            print("ONE_BOT_RUNTIME_READINESS_HOLD " + code)
        return 2
    print("ONE_BOT_RUNTIME_STRUCTURE_PASS")
    print("NO_TELEGRAM_REQUEST_OR_CONTAINER_MUTATION")
    print("LIVE_PROVIDER_UPLOAD_READBACK_AND_RECOVERY_NOT_TESTED")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
