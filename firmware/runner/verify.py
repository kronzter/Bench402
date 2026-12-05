"""Verify bench v1 records from the physical bench. Run with a Python that has jsonschema:

    python firmware/runner/verify.py <record.json>...          any health/run records
    python firmware/runner/verify.py --pair <fail.json> <pass.json>   plus 1A pair checks

1. Draft 2020-12 schema validation (with format checking) of every record.
2. For records with a capture: startedAt is RFC 3339 UTC, every primary packet is from
   the DUT address and inside the window, and the window rebuilt from the job's raw
   scanner.log (not from the record) reproduces the recorded packets and finding
   (for INFRA_ERROR records, only the packets).
3. --pair: distinct job IDs and digests; same boards, DUT address, expected name,
   recipe and window; one PASS and one FAIL.

Raw logs are found beside the record (<job>/result.json layout) or in <record dir>/<jobId>/.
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


def job_dir_for(path: pathlib.Path, rec: dict) -> pathlib.Path:
    return path.parent if (path.parent / "scanner.log").exists() else path.parent / rec["jobId"]


def window_id(job_dir: pathlib.Path, rec: dict) -> str:
    meta = job_dir / "meta.json"
    if meta.exists():
        wid = json.loads(meta.read_text(encoding="utf-8")).get("captureWindowId")
        if wid:
            return wid
    return rec["jobId"]  # 1A used the job id as the capture window id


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


def main(paths: list[str], pair: bool = False) -> int:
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
        if "capture" not in rec:
            print(f"{path.name}: {rec.get('command')} {rec.get('status') or rec.get('outcome')}"
                  f"{'/' + rec['finding']['code'] if 'finding' in rec else ''} (no capture to re-decode)")
            continue
        cap, dut = rec["capture"], rec["boards"]["dutAddress"]
        # jsonschema skips "date-time" unless rfc3339-validator is installed; check it here.
        if not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z", cap["startedAt"]):
            problems.append(f"{path.name}: startedAt is not RFC 3339 UTC: {cap['startedAt']}")
        else:
            dt.datetime.fromisoformat(cap["startedAt"].replace("Z", "+00:00"))
        for pk in cap["primaryPackets"]:
            if pk["advertiser"] != dut or not 0 <= pk["offsetMs"] < cap["durationMs"]:
                problems.append(f"{path.name}: packet not attributable to DUT window: {pk}")
        job_dir = job_dir_for(path, rec)
        if not (job_dir / "scanner.log").exists():
            problems.append(f"{path.name}: no raw scanner.log beside the record to re-decode")
            continue
        v =adv.judge_capture(raw_window(job_dir, window_id(job_dir, rec)), dut=dut,
                              expected_name=rec["expectedName"], duration_ms=cap["durationMs"])
        if rec["outcome"] == "INFRA_ERROR":
            same = v.primary == cap["primaryPackets"]
        else:
            same = (v.outcome, v.code, v.primary) == (rec["outcome"], rec["finding"]["code"], cap["primaryPackets"])
        print(f"re-decode {path.name} from {job_dir.relative_to(REPO)}/scanner.log: "
              f"{v.outcome}/{v.code}, {len(v.primary)} primary, {len(v.scan_responses)} scan responses -> "
              f"{'reproduces record' if same else 'DIFFERS'}")
        if not same:
            problems.append(f"{path.name}: raw re-decode differs from record")

    if pair:
        if len(recs) != 2:
            problems.append("--pair needs exactly two records")
    if pair and len(recs) == 2:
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
    argv = sys.argv[1:]
    sys.exit(main([a for a in argv if a != "--pair"], pair="--pair" in argv))
