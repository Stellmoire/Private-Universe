"""Bounded browser distribution observations; never a reuse grant."""
import hashlib
import json
import os
from pathlib import Path
import re
import stat

if __package__:
    from ops import ci_downloads, ci_provenance as c, ci_browser_runtime as runtime
else:
    import ci_downloads, ci_provenance as c, ci_browser_runtime as runtime

STEP = "Record browser distribution inputs"
POLICY = "ops/ci_browser_inputs.py"
LANES = {"browser-core", "browser-extended"}
MAX_FILES = 4096
MAX_BYTES = 1024**3


def walk_error(error):
    raise error


def files_digest(root):
    root = Path(root)
    c.require(root.is_dir() and not root.is_symlink(), "Invalid browser distribution root")
    records, total = [], 0
    for directory, dirs, files in os.walk(root, followlinks=False, onerror=walk_error):
        for name in sorted(dirs + files):
            path = Path(directory) / name
            relative = path.relative_to(root).as_posix()
            c.require(len(relative) <= 512 and len(records) < MAX_FILES,
                      "Browser distribution inventory exceeds bound")
            info = path.lstat()
            if stat.S_ISDIR(info.st_mode):
                records.append([relative, "directory"])
                continue
            c.require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1
                      and total + info.st_size <= MAX_BYTES,
                      "Nonregular or oversized browser distribution entry")
            digest = hashlib.sha256()
            with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), "rb") as stream:
                opened = os.fstat(stream.fileno())
                c.require((opened.st_dev, opened.st_ino, opened.st_size, opened.st_mtime_ns, opened.st_ctime_ns)
                          == (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns),
                          "Browser distribution entry changed")
                count = 0
                while chunk := stream.read(1024 * 1024):
                    count += len(chunk)
                    c.require(count <= info.st_size, "Browser distribution entry grew")
                    digest.update(chunk)
                after = os.fstat(stream.fileno())
            c.require(count == info.st_size and after.st_size == info.st_size
                      and after.st_mtime_ns == info.st_mtime_ns
                      and after.st_ctime_ns == opened.st_ctime_ns,
                      "Browser distribution entry changed")
            total += count
            records.append([relative, "file", info.st_mode & 0o111, count, digest.hexdigest()])
    count = sum(record[1] == "file" for record in records)
    c.require(count > 0 and total > 0, "Empty browser distribution")
    canonical = json.dumps(sorted(records), separators=(",", ":"), ensure_ascii=True).encode()
    return {"sha256": c.sha(canonical), "files": count, "bytes": total}


def selected_roots(output):
    binary = ci_downloads.shell_binary(output)
    shell = binary.parent.parent
    matches = re.findall(r"^.*\(playwright ffmpeg v([0-9]+)\)\n"
                         r"  Install location:\s+([^\n]+)$", output, re.M)
    c.require(len(matches) == 1, "Expected one Playwright FFmpeg helper")
    revision, location = matches[0]
    helper = Path(location.strip())
    executable = helper / "ffmpeg-linux"
    c.require(helper.is_absolute() and helper.name == "ffmpeg-" + revision
              and helper.parent == shell.parent and executable.is_file()
              and not executable.is_symlink() and os.access(executable, os.X_OK),
              "Invalid Playwright FFmpeg helper")
    return shell, helper, binary


def static(repo, source):
    revision = source["checkout"]["commit"]
    result = {"schema": 1, "source_tree": source["checkout"]["tree"],
            "workflow_sha256": c.blob_digest(repo, revision, c.WORKFLOW),
            "lock_sha256": c.blob_digest(repo, revision, "package-lock.json"),
            "policy_sha256": c.blob_digest(repo, revision, POLICY)}
    marker = c.git(repo, "ls-tree", revision, "--", runtime.POLICY).decode().strip()
    if marker:
        c.require(re.fullmatch(r"100644 blob [0-9a-f]{40}\t" + re.escape(runtime.POLICY), marker),
                  "Unexpected native runtime policy object")
        result.update(schema=2, runtime_policy_sha256=c.blob_digest(repo, revision, runtime.POLICY))
    return result


def observe(repo, source):
    output = c.command("npx", "--no-install", "playwright", "install", "--dry-run",
                       "--only-shell", "chromium", cwd=repo).decode("utf-8")
    shell, helper, binary = selected_roots(output)
    result = {**static(repo, source), "shell_revision": shell.name,
            "helper_revision": helper.name, "shell": files_digest(shell),
            "helper": files_digest(helper),
            "shell_binary_sha256": ci_downloads.file_digest(binary)}
    if result["schema"] == 2:
        result["native_runtime"] = runtime.observe(shell, helper, binary)
    return result


def native_comparison(before, after):
    """Preserve both observations; never turn a changing observation into equality."""
    runtime.verify(before)
    runtime.verify(after)
    differences = {target: sorted(key for key in before[target]
                                  if before[target][key] != after[target][key])
                   for target in sorted(runtime.TARGETS)}
    return {"before": before, "after": after,
            "differences": {target: fields for target, fields in differences.items() if fields},
            "status": "match" if before == after else "different"}


def verify(repo, source, proof, browser_digest):
    expected = static(repo, source)
    fields = set(expected) | {"shell_revision", "helper_revision", "shell", "helper", "shell_binary_sha256"}
    if expected["schema"] == 2:
        fields.add("native_runtime")
    c.require(isinstance(proof, dict)
              and set(proof) == fields
              and all(proof[k] == v for k, v in expected.items())
              and re.fullmatch(r"chromium_headless_shell-[0-9]+", proof["shell_revision"])
              and re.fullmatch(r"ffmpeg-[0-9]+", proof["helper_revision"])
              and c.DIGEST.fullmatch(proof["shell_binary_sha256"])
              and proof["shell_binary_sha256"] == browser_digest,
              "Wrong browser distribution source or binary identity")
    for item in (proof["shell"], proof["helper"]):
        c.require(isinstance(item, dict) and set(item) == {"sha256", "files", "bytes"}
                  and c.DIGEST.fullmatch(item["sha256"])
                  and type(item["files"]) is int and 0 < item["files"] <= MAX_FILES
                  and type(item["bytes"]) is int and 0 < item["bytes"] <= MAX_BYTES,
                  "Invalid browser distribution digest")
    if expected["schema"] == 2:
        native = proof["native_runtime"]
        c.require(isinstance(native, dict) and set(native) == {"before", "after", "differences", "status"}
                  and native == native_comparison(native["before"], native["after"]),
                  "Wrong native runtime comparison")
    return True


def begin(repo, env):
    lane = env["GITHUB_JOB"]
    c.require(lane in LANES, "Unexpected browser lane")
    source = c.source(repo, env, expected_job=lane)
    c.dump(Path(env["RUNNER_TEMP"]) / "velour-browser-inputs.json", observe(repo, source))


def finish(repo, env, source, browser_digest):
    before = c.decode((Path(env["RUNNER_TEMP"]) / "velour-browser-inputs.json").read_bytes())
    after = observe(repo, source)
    if before.get("schema") == 2 and after.get("schema") == 2:
        pre = before.pop("native_runtime")
        post = after.pop("native_runtime")
        c.require(before == after, "Browser distribution changed during tests")
        after["native_runtime"] = native_comparison(pre, post)
        print("NATIVE_RUNTIME_OBSERVATION " + json.dumps(
            {"status": after["native_runtime"]["status"],
             "differences": after["native_runtime"]["differences"]}, sort_keys=True))
    else:
        c.require(before == after, "Browser distribution changed during tests")
    verify(repo, source, after, browser_digest)
    return after


if __name__ == "__main__":
    begin(".", os.environ)
