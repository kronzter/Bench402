"""Verify the 1A hardware pair (plan §5). Run with a Python that has jsonschema:

    python firmware/runner/verify_1a.py evidence/p1/1a/bench-fail.json evidence/p1/1a/bench-pass.json

1. Draft 2020-12 schema validation (with format checking) of both records.
2. Cross-checks the schema cannot express: distinct job IDs and digests; same
   boards, DUT address, expected name and window; every primary packet from the
   DUT address and inside the window.
3. Re-decode: rebuild the window from the job's raw scanner.log (not from the
   record) and check the decoder reproduces the recorded packets and finding.
"""

from __future__ import annotations

import datetime as dt
import json
import pathlib
import re
import sys

import jsonschema

import adv

REPO = pathlib.Path(__file__).resolve().parents[2]
SCHEMA = json.loads((REPO / "schema" / "bench-v1.schema.json").read_text(encoding="utf-8"))


def raw_window(job_dir: pathlib.Path, job: str) -> list[dict]:
    packets = []
    for line in (job_dir / "scanner.log").read_text(encoding="utf-8").splitlines():
        _, _, text = line.partition(" ")
        if not text.startswith("{"):
            continue
        ev = json.loads(text)
        if ev.get("ev") == "adv" and ev.get("id") == job:
            packets.append({"kind": ev["kind"], "advertiser": ev["addr"], "offsetMs": ev["t_us"] // 1000,
                            "payloadHex": ev["data"]})
    return packets


def main(paths: list[str]) -> int:
    validator = jsonschema.Draft202012Validator(SCHEMA, format_checker=jsonschema.FormatChecker())
    recs, problems = [], []
    for p in paths:
        path = pathlib.Path(p).resolve()
        rec = json.loads(path.read_text(encoding="utf-8"))
        errs = list(validator.iter_errors(rec))
        problems += [f"{path.name}: schema: {e.message}" for e in errs]
        print(f"schema {path.name}: {'valid' if not errs else f'{len(errs)} error(s)'}")
        recs.append((path, rec))

    for path, rec in recs:
        cap, dut = rec["capture"], rec["boards"]["dutAddress"]
        # jsonschema skips "date-time" unless rfc3339-validator is installed; check it here.
        if not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z", cap["startedAt"]):
            problems.append(f"{path.name}: startedAt is not RFC 3339 UTC: {cap['startedAt']}")
        else:
            dt.datetime.fromisoformat(cap["startedAt"].replace("Z", "+00:00"))
        for pk in cap["primaryPackets"]:
            if pk["advertiser"] != dut or not 0 <= pk["offsetMs"] < cap["durationMs"]:
                problems.append(f"{path.name}: packet not attributable to DUT window: {pk}")
        job_dir = path.parent / rec["jobId"]
        v = adv.judge_capture(raw_window(job_dir, rec["jobId"]), dut=dut, expected_name=rec["expectedName"],
                              duration_ms=cap["durationMs"])
        same = (v.outcome, v.code, v.primary) == (rec["outcome"], rec["finding"]["code"], cap["primaryPackets"])
        print(f"re-decode {path.name} from {job_dir.relative_to(REPO)}/scanner.log: "
              f"{v.outcome}/{v.code}, {len(v.primary)} primary, {len(v.scan_responses)} scan responses -> "
              f"{'reproduces record' if same else 'DIFFERS'}")
        if not same:
            problems.append(f"{path.name}: raw re-decode differs from record")

    if len(recs) == 2:
        (_, a), (_, b) = recs
        for key, differ in (("jobId", True), ("flashedSha256", True), ("boards", False), ("expectedName", False),
                            ("recipe", False)):
            if (a[key] != b[key]) != differ:
                problems.append(f"{key} must {'differ' if differ else 'agree'}")
        if a["capture"]["durationMs"] != b["capture"]["durationMs"]:
            problems.append("window length must agree")
        if {a["outcome"], b["outcome"]} != {"PASS", "FAIL"}:
            problems.append("pair must contain one PASS and one FAIL")
        print("cross-checks: distinct job IDs and digests; same boards, DUT address, name, recipe and window; "
              "opposite outcomes")

    for p in problems:
        print("PROBLEM:", p)
    print("RESULT:", "OK" if not problems else f"{len(problems)} problem(s)")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
