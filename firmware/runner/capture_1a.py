"""Milestone 1A manual capture (kept for reproducibility; M2 uses bench.py).

    python firmware/runner/capture_1a.py --variant buggy --job p1-1a-buggy-01
    python firmware/runner/capture_1a.py --variant fixed --job p1-1a-fixed-01

Runs job.run_job() on a local demo build and writes evidence/p1/1a/<job>/ with result.json
and raw logs. Exits 0 for PASS/FAIL, 3 for INFRA_ERROR. The 1A evidence itself was produced
by the pre-M2 version of this file at commit d2e160a (same sequence; capture window id was the
job id, now a short timestamped id).
"""

from __future__ import annotations

import argparse
import json
import pathlib
import re
import sys

import hw
import job

DEMO_BUILDS = {"buggy": hw.FIRMWARE / "demo" / "build-buggy", "fixed": hw.FIRMWARE / "demo" / "build-fixed"}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--variant", choices=sorted(DEMO_BUILDS), required=True)
    ap.add_argument("--job", required=True)
    ap.add_argument("--window-ms", type=int, default=5000)
    ap.add_argument("--expected-name", default="LabSensor")
    ap.add_argument("--out", type=pathlib.Path, default=job.REPO / "evidence" / "p1" / "1a")
    args = ap.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}", args.job):
        ap.error("job id must match [A-Za-z0-9][A-Za-z0-9._-]{0,127}")
    out = args.out / args.job
    if out.exists():
        ap.error(f"{out} exists; job ids are single-use")
    image = DEMO_BUILDS[args.variant] / "bench402-demo.bin"
    result = job.run_job(args.job, image, args.expected_name, args.window_ms, out)
    (out / "result.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    f = result["finding"]
    print(json.dumps({"job": args.job, "variant": args.variant, "outcome": result["outcome"], "code": f["code"],
                      "detail": f["detail"], "flashedSha256": result.get("flashedSha256"),
                      "evidence": str(out.relative_to(job.REPO))}, indent=2))
    return 3 if result["outcome"] == "INFRA_ERROR" else 0


if __name__ == "__main__":
    sys.exit(main())
