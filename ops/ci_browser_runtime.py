"""Observe native ELF startup dependency bytes; not an immutable runtime proof."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess

if __package__:
    from ops import ci_provenance as c
else:
    import ci_provenance as c

POLICY = "ops/ci_browser_runtime.py"
LOADER = "/lib64/ld-linux-x86-64.so.2"
TOOLS = ("node", "ffmpeg", "ffprobe")
TARGETS = {"node", "ffmpeg", "ffprobe", "chromium", "playwright-ffmpeg"}
MAX_FILES = 512
MAX_BYTES = 2 * 1024**3
CLEAN_ENV = {"PATH": "/usr/bin:/bin", "LC_ALL": "C", "LANG": "C"}
SYSTEM_ROOTS = (Path("/usr/lib"), Path("/lib"), Path("/usr/lib64"), Path("/lib64"))
TOOL_ROOTS = (Path("/usr/bin"), Path("/bin"), Path("/usr/local/bin"),
              Path("/opt/hostedtoolcache/node/22.22.1/x64/bin"))


def within(path, roots):
    return any(path.is_relative_to(root) for root in roots)


def stable_file(path):
    info = path.lstat()
    c.require(stat.S_ISREG(info.st_mode) and 0 < info.st_size <= MAX_BYTES,
              "Invalid native runtime file")
    digest = hashlib.sha256()
    def identity(value):
        return (value.st_dev, value.st_ino, value.st_size,
                value.st_mtime_ns, value.st_ctime_ns, value.st_mode)
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), "rb") as stream:
        c.require(identity(os.fstat(stream.fileno())) == identity(info), "Native runtime changed")
        count = 0
        while chunk := stream.read(1024 * 1024):
            count += len(chunk)
            c.require(count <= info.st_size, "Native runtime grew")
            digest.update(chunk)
        c.require(count == info.st_size and identity(os.fstat(stream.fileno())) == identity(info),
                  "Native runtime changed")
    return [count, info.st_mode & 0o111, digest.hexdigest()]


def run(*args):
    return subprocess.check_output(args, env=CLEAN_ENV, stderr=subprocess.STDOUT,
                                   timeout=30, text=True)


def is_loader_alias(path):
    candidate = Path(path)
    try:
        return (candidate.is_absolute() and within(candidate, SYSTEM_ROOTS)
                and candidate.resolve(strict=True) == Path(LOADER).resolve(strict=True))
    except (OSError, RuntimeError):
        return False


def parse_loader(output):
    paths = {}
    named = anonymous = 0
    for line in output.splitlines():
        line = line.strip()
        if not line:
            continue
        if re.fullmatch(r"linux-vdso\.so\.1\s+(?:=>\s+)?\(0x[0-9a-f]+\)", line):
            named += 1
            c.require(named == 1, "Duplicate named vDSO")
            continue
        if re.fullmatch(r"\(0x[0-9a-f]+\)", line):
            # Address-only records may appear before, among, or after named entries.
            # They are not file identities. Bound their number and independently
            # verify named ELF dependencies below; never treat them as vDSO proof.
            anonymous += 1
            c.require(anonymous <= 4, "Too many anonymous memory mappings")
            continue
        match = re.fullmatch(r"([^\s/]+)\s+=>\s+(/[^\s]+)\s+\(0x[0-9a-f]+\)", line)
        direct = re.fullmatch(r"(/[^\s]+)\s+\(0x[0-9a-f]+\)", line)
        mapped = re.fullmatch(r"(/[^\s]+)\s+=>\s+(/[^\s]+)\s+\(0x[0-9a-f]+\)", line)
        if match:
            name, path = match.groups()
        elif direct and is_loader_alias(direct[1]):
            name, path = "ELF_LOADER", LOADER
        elif mapped and all(is_loader_alias(v) for v in mapped.groups()):
            name, path = "ELF_LOADER", LOADER
        else:
            # Expose only shape, never raw loader output or host paths.
            kind = ("missing" if "not found" in line else "mapped" if "=>" in line
                    else "direct" if line.startswith("/") else "other")
            shape = re.sub(r"/[^\s]+", "<path>", line)
            shape = re.sub(r"0x[0-9a-fA-F]+", "<addr>", shape)
            # Replace every word with its length; retain punctuation and whitespace shape.
            shape = re.sub(r"[A-Za-z0-9_]+", lambda m: "w" + str(len(m[0])), shape)
            raise ValueError("Unresolved or unexpected dynamic loader dependency (" + kind
                             + ", shape=" + repr(shape[:160]) + ")")
        c.require(name not in paths and len(paths) < MAX_FILES, "Duplicate or oversized dependency list")
        paths[name] = Path(path)
    c.require(paths.get("ELF_LOADER") == Path(LOADER), "Missing expected dynamic loader")
    memory = ("anonymous-" + str(named) + "-" + str(anonymous) if anonymous
              else "named-vdso" if named else "none")
    return paths, memory


def dependency_paths(binary):
    program = run("/usr/bin/readelf", "-lW", str(binary))
    interpreters = re.findall(r"\[Requesting program interpreter: ([^\]]+)\]", program)
    if not interpreters:
        dynamic = run("/usr/bin/readelf", "-dW", str(binary))
        c.require("(NEEDED)" not in dynamic and "There is no dynamic section" in dynamic,
                  "Unsupported interpreter-free ELF")
        return {}, 'none'
    c.require(interpreters == [LOADER], "Unexpected native interpreter")
    return parse_loader(run(LOADER, "--list", str(binary)))


def observed_closure(binary, distribution_roots, cache):
    binary = binary.resolve(strict=True)
    c.require(within(binary, (*SYSTEM_ROOTS, *distribution_roots, *TOOL_ROOTS)),
              "Native executable outside allowed runtime roots")
    records = []
    total = 0
    paths, memory = dependency_paths(binary)
    resolved_files = []
    for name, path in [("EXECUTABLE", binary), *sorted(paths.items())]:
        resolved = path.resolve(strict=True)
        roots = (*SYSTEM_ROOTS, *distribution_roots)
        c.require(within(resolved, (*roots, *TOOL_ROOTS) if name == "EXECUTABLE" else roots),
                  "Native dependency outside allowed runtime roots")
        if resolved not in cache:
            cache[resolved] = stable_file(resolved)
        info = cache[resolved]
        total += info[0]
        c.require(total <= MAX_BYTES and len(records) < MAX_FILES, "Native closure exceeds bound")
        location = str(resolved)
        for i, root in enumerate(distribution_roots):
            if resolved.is_relative_to(root):
                location = f"distribution-{i}/" + resolved.relative_to(root).as_posix()
                break
        records.append([name, location, *info])
        resolved_files.append(resolved)
    if memory.startswith("anonymous-"):
        # A bare address is not proof of what was mapped. Independently
        # require every explicit ELF NEEDED edge to resolve to a named file.
        # The anonymous mapping remains recorded and unverified.
        needed = set()
        provided = set(paths) | {Path(LOADER).name}
        for path in set(resolved_files):
            dynamic = run("/usr/bin/readelf", "-dW", str(path))
            needed.update(re.findall(r"\(NEEDED\).*?\[([^\]]+)\]", dynamic))
            provided.update(re.findall(r"\(SONAME\).*?\[([^\]]+)\]", dynamic))
        c.require(needed <= provided, "Unresolved named ELF dependency")
    raw = json.dumps(sorted(records), separators=(",", ":"), ensure_ascii=True).encode()
    return {"sha256": c.sha(raw), "files": len(records), "bytes": total, "memory_mapping": memory}


def observe(shell, helper, browser):
    c.require(not any(k.startswith("LD_") and v for k, v in os.environ.items()),
              "Dynamic loader override is not supported")
    preload = Path("/etc/ld.so.preload")
    c.require(not preload.exists() or not preload.read_bytes().strip(), "System preload is not supported")
    distribution_roots = (shell.resolve(strict=True), helper.resolve(strict=True))
    binaries = {"chromium": browser, "playwright-ffmpeg": helper / "ffmpeg-linux"}
    for tool in TOOLS:
        location = shutil.which(tool)
        c.require(location is not None, "Missing native runtime tool")
        path = Path(location).resolve(strict=True)
        c.require(within(path, TOOL_ROOTS), "Unexpected native tool path")
        binaries[tool] = path
    cache = {}
    result = {}
    for name, path in sorted(binaries.items()):
        try:
            result[name] = observed_closure(path, distribution_roots, cache)
        except ValueError as exc:
            raise ValueError("Native runtime target " + name + ": " + str(exc)) from None
    return result


def verify(value):
    c.require(isinstance(value, dict) and set(value) == TARGETS, "Incomplete native runtime observation")
    for item in value.values():
        c.require(isinstance(item, dict) and set(item) == {"sha256", "files", "bytes", "memory_mapping"}
                  and isinstance(item["memory_mapping"], str)
                  and (item["memory_mapping"] in ("none", "named-vdso")
                       or re.fullmatch(r"anonymous-[01]-[1-4]", item["memory_mapping"]))
                  and isinstance(item["sha256"], str) and c.DIGEST.fullmatch(item["sha256"])
                  and type(item["files"]) is int and 0 < item["files"] <= MAX_FILES
                  and type(item["bytes"]) is int and 0 < item["bytes"] <= MAX_BYTES,
                  "Invalid native runtime observation")
    return True
