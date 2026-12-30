"""Six independent CI lanes and a fail-closed checks gate.

Version 2 receipts are diagnostic observations. Version 1 reuse is intentionally
not applicable to this job topology. No skip/deployment authority.
"""
import argparse
import json
import os
from pathlib import Path

if __package__:
    from ops import ci_provenance as c, ci_hermetic_unit as h, ci_browser_inputs as b
else:
    import ci_provenance as c, ci_hermetic_unit as h, ci_browser_inputs as b

LANES = {
    "contracts": ("node", "npm", "python", "packages"),
    "unit": ("node", "npm", "python", "ffmpeg", "packages"),
    "postgres": ("node", "npm", "python", "ffmpeg", "docker", "packages"),
    "browser-core": ("node", "npm", "python", "ffmpeg", "browser", "packages"),
    "browser-extended": ("node", "npm", "python", "ffmpeg", "browser", "packages"),
    "container": ("node", "npm", "python", "docker", "packages"),
}


def gate(results):
    c.require(isinstance(results, dict) and set(results) == set(LANES),
              "Missing or unexpected mandatory CI lanes")
    for lane in LANES:
        result = results[lane]
        c.require(isinstance(result, dict) and result.get("result") == "success",
                  "Mandatory CI lane did not succeed: " + lane)
    return True


def lane_source(repo, env):
    lane = env["GITHUB_JOB"]
    c.require(lane in LANES, "Unexpected CI lane")
    return {"lane": lane, "source": c.source(repo, env, expected_job=lane)}


def receipt(before, after, toolchain):
    c.require(isinstance(before, dict) and before == after and
              before.get("lane") in LANES, "Lane/source changed")
    return {"schema": 2, **before, "toolchain": toolchain}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["begin", "finish", "gate"])
    args = parser.parse_args()
    if args.command == "gate":
        gate(c.decode(os.environ["CI_NEEDS"].encode()))
        print("ALL_SIX_REQUIRED_LANES_SUCCESS")
        return
    root = Path(os.environ["RUNNER_TEMP"])
    start = root / "velour-lane-start.json"
    current = lane_source(".", os.environ)
    if args.command == "begin":
        c.dump(start, current)
    else:
        before = c.decode(start.read_bytes())
        result = receipt(before, current, c.toolchain(".", os.environ,
                         measurements=LANES[current["lane"]]))
        if current["lane"] == "unit":
            proof = c.decode((root / "velour-hermetic-unit.json").read_bytes())
            h.verify_receipt(".", current["source"], proof)
            result.update(schema=3, hermetic=proof)
        if current["lane"] in b.LANES:
            proof = b.finish(".", os.environ, current["source"], result["toolchain"]["browser"])
            result.update(schema=3, browser_distribution=proof)
        c.dump(root / "velour-lane-receipt.json", result)


if __name__ == "__main__":
    main()
