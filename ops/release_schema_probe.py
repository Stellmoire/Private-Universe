"""Fixed read-only probe of a quiesced Velour database through the candidate.

The caller is the existing protected host adapter, holding the release lock
and attesting the exact old container and reviewed immutable candidate.
No remote command, arbitrary mount, password value or write mode is accepted.
"""
import os
from pathlib import Path, PurePosixPath
import re
import stat

if __package__:
    from . import capture_point, offsite
else:
    import capture_point
    import offsite

need = offsite.need
FIELDS = {"format", "operation", "decision", "expectedStateSha256",
          "schemaContractSha256", "evidenceSha256", "pending", "reconciliation",
          "writeAuthorized", "deployAuthorized"}
ALLOWED_PG = {"PGHOST", "PGPORT", "PGDATABASE", "PGUSER", "PGPASSWORD_FILE"}
SOCKET = "/run/velour-schema-probe/socket"
PASSWORD = "/run/velour-schema-probe/password"


def noop(report):
    need(isinstance(report, dict) and set(report) == FIELDS
         and type(report["format"]) is int and report["format"] == 1
         and report["operation"] == "check"
         and report["decision"] == "no-op"
         and report["pending"] == [] and report["reconciliation"] == []
         and report["writeAuthorized"] is False and report["deployAuthorized"] is False
         and all(isinstance(report[k], str) and capture_point.DIGEST.fullmatch(report[k])
                 for k in ("expectedStateSha256", "schemaContractSha256", "evidenceSha256")),
         "Compatible release requires a verified no-op schema plan")
    return dict(report)


def absolute(value):
    need(isinstance(value, str) and 0 < len(value) <= 4096
         and not any(ord(ch) < 32 or ord(ch) == 127 or ch == "," for ch in value),
         "Invalid private mount path")
    path = PurePosixPath(value)
    need(path.is_absolute() and path != PurePosixPath("/")
         and ".." not in path.parts and str(path) == value and not value.startswith("//"),
         "Noncanonical private mount path")
    return path


def source_for(mounts, value, *, directory):
    path = absolute(value)
    matches = []
    for m in mounts:
        destination = PurePosixPath(m["Destination"])
        if path == destination or destination in path.parents:
            matches.append(m)
        if directory and path in destination.parents:
            raise ValueError("Nested mount in private socket directory")
    need(len(matches) == 1, "Missing or ambiguous private bind mount")
    mount = matches[0]
    need(mount["Type"] == "bind", "Private socket and password must be bind mounts")
    dest = absolute(mount["Destination"])
    host = Path(str(absolute(mount["Source"]))) / Path(str(path.relative_to(dest)))
    need(host.resolve(strict=True) == host, "Private bind source is not canonical")
    mode = host.stat().st_mode
    need(stat.S_ISDIR(mode) if directory else stat.S_ISREG(mode), "Wrong private bind source type")
    return host


def command(container, image):
    need(isinstance(image, str) and image.startswith("sha256:")
         and capture_point.DIGEST.fullmatch(image[7:]), "Exact probe image required")
    state, config = container["State"], container["Config"]
    need(state["Running"] is False and state["ExitCode"] == 0
         and not state.get("Restarting") and config["User"] == "node",
         "Probe requires cleanly stopped non-root application")
    env = {}
    for entry in config["Env"]:
        key, sep, value = entry.partition("=")
        need(sep and key and key not in env, "Invalid or duplicate runtime environment")
        env[key] = value
    need(all(not v for k,v in env.items()
             if (k.startswith("PG") and k not in ALLOWED_PG) or k == "DATABASE_URL"),
         "Ambient PostgreSQL configuration is not supported")
    need(env.get("PGDATABASE") == "velour"
         and re.fullmatch(r"[a-z][a-z0-9_]{0,62}", env.get("PGUSER", ""))
         and env["PGUSER"] != "postgres", "Exact private Velour role required")
    port = env.get("PGPORT", "5432")
    need(re.fullmatch(r"[1-9][0-9]{0,4}", port) and int(port) <= 65535,
         "Invalid private socket port")
    sock = source_for(container["Mounts"], env.get("PGHOST"), directory=True)
    password = source_for(container["Mounts"], env.get("PGPASSWORD_FILE"), directory=False)
    endpoint = sock/(".s.PGSQL."+port)
    need(stat.S_ISSOCK(endpoint.lstat().st_mode), "Private PostgreSQL socket missing")
    # Only the existing socket directory and one password file are projected
    # read-only; never forward application/provider/Telegram credentials.
    return ("docker", "run", "--rm", "--pull=never", "--network=none",
            "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges",
            "--no-healthcheck", "--user=node", "--workdir=/app",
            "--mount", f"type=bind,src={sock},dst={SOCKET},readonly",
            "--mount", f"type=bind,src={password},dst={PASSWORD},readonly",
            "--env", "PGHOST="+SOCKET, "--env", "PGPORT="+port,
            "--env", "PGDATABASE=velour", "--env", "PGUSER="+env["PGUSER"],
            "--env", "PGPASSWORD_FILE="+PASSWORD, "--entrypoint", "node",
            image, "/app/server/postgres-migration-plan-cli.mjs", "--check")


def read(run, container, image):
    raw = run(*command(container, image), timeout=120)
    need(isinstance(raw, str) and 0 < len(raw.encode()) <= offsite.MAX_META,
         "Invalid schema probe output")
    return noop(offsite.object_json(raw))
