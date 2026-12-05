"""Milestone 1A manual capture: one ble.adv measurement on the real bench.

    python firmware/runner/capture_1a.py --variant buggy --job p1-1a-buggy-01
    python firmware/runner/capture_1a.py --variant fixed --job p1-1a-fixed-01

Sequence (plan §4): golden control seen by B -> flash + verify demo variant on A
(flashing replaces golden, so no golden packet can fall inside the window) ->
open A's UART, reset A, open one bounded window on B filtered to A's address ->
decode primary payloads -> restore golden and confirm B sees it again.

Writes evidence/p1/1a/<job>/ with result.json (bench v1, source=hardware) and raw
scanner, UART and esptool logs. Exits 0 for PASS/FAIL, 3 for INFRA_ERROR.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import pathlib
import re
import sys
import time

import adv
import hw

REPO = hw.FIRMWARE.parent
GOLDEN_BUILD = hw.FIRMWARE / "golden" / "build"
DEMO_BUILDS = {"buggy": hw.FIRMWARE / "demo" / "build-buggy", "fixed": hw.FIRMWARE / "demo" / "build-fixed"}
CONTROL_MS = 3000
BOOT_SETTLE_S = 1.5


def golden_seen(scanner: hw.Scanner, window_id: str, dut: str, log: dict) -> bool:
    start, advs, end = scanner.scan(window_id, CONTROL_MS, dut)
    marker = hw.CONFIG["goldenMarkerHex"]
    hits = [a for a in advs if a["kind"] in adv.PRIMARY_KINDS and marker in a["data"].lower()]
    log[window_id] = {"start": start, "end": end, "packets": len(advs), "goldenPackets": len(hits),
                      "sample": hits[0] if hits else None}
    return bool(hits)


def run_golden(port: str, esptool_log: list[str]) -> list[str]:
    hw.flash(port, GOLDEN_BUILD, esptool_log)
    tap = hw.UartTap(port)
    tap.start_and_reset()
    time.sleep(BOOT_SETTLE_S)
    return tap.stop()


def strip_ts(lines: list[str]) -> list[str]:
    return [l.split(" ", 1)[1] if " " in l else "" for l in lines]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--variant", choices=sorted(DEMO_BUILDS), required=True)
    ap.add_argument("--job", required=True)
    ap.add_argument("--window-ms", type=int, default=5000)
    ap.add_argument("--expected-name", default="LabSensor")
    ap.add_argument("--out", type=pathlib.Path, default=REPO / "evidence" / "p1" / "1a")
    args = ap.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}", args.job):
        ap.error("job id must match [A-Za-z0-9][A-Za-z0-9._-]{0,63}")
    out = args.out / args.job
    if out.exists():
        ap.error(f"{out} exists; job ids are single-use")
    out.mkdir(parents=True)

    cfg = hw.CONFIG
    dut = cfg["dut"]["bleAddress"]
    image = DEMO_BUILDS[args.variant] / "bench402-demo.bin"
    flashed_sha = hw.sha256_file(image)
    boards = {"benchId": cfg["benchId"], "dutSerialId": cfg["dut"]["bridgeSerial"],
              "instrumentSerialId": cfg["instrument"]["bridgeSerial"], "dutAddress": dut}
    scanner_raw: list[str] = []
    esptool_log: list[str] = []
    control: dict = {}
    uart: list[str] = []
    meta = {"job": args.job, "variant": args.variant, "image": str(image.relative_to(REPO)),
            "flashedSha256": flashed_sha, "windowMs": args.window_ms, "expectedName": args.expected_name}
    result: dict = {"version": 1, "source": "hardware", "command": "run", "jobId": args.job,
                    "recipe": "ble.adv", "expectedName": args.expected_name}
    scanner = None
    try:
        port_a, port_b = hw.port_for(cfg["dut"]["bridgeSerial"]), hw.port_for(cfg["instrument"]["bridgeSerial"])
        meta["ports"] = {"A": port_a, "B": port_b}
        scanner = hw.Scanner(port_b, scanner_raw)
        meta["scanner"] = scanner.self_report()

        # 1. Golden control on A, seen by B.
        golden_uart = run_golden(port_a, esptool_log)
        meta["goldenUart"] = strip_ts(golden_uart)
        if not any(f"addr={dut}" in l for l in golden_uart):
            raise hw.BenchError("BOARD_ID_MISMATCH", f"golden image on A did not report addr={dut}")
        if not golden_seen(scanner, f"{args.job}-ctl-pre", dut, control):
            raise hw.BenchError("CONTROL_BEACON_MISSING", "B did not see the golden beacon from A before the run")

        # 2. Flash + verify the demo variant (overwrites golden), then a fresh window.
        hw.flash(port_a, DEMO_BUILDS[args.variant], esptool_log)
        tap = hw.UartTap(port_a)
        scanner.flush()
        tap.start_and_reset()
        started_at = dt.datetime.now(dt.timezone.utc)
        start, advs, end = scanner.scan(args.job, args.window_ms, dut)
        uart = tap.stop()

        packets = [{"kind": a["kind"], "advertiser": a["addr"], "offsetMs": a["t_us"] // 1000,
                    "payloadHex": a["data"]} for a in advs]
        marker = cfg["goldenMarkerHex"]
        if any(marker in p["payloadHex"].lower() for p in packets):
            raise hw.BenchError("CAPTURE_INTERRUPTED", "golden beacon payload appeared inside the demo window")
        verdict = adv.judge_capture(packets, dut=dut, expected_name=args.expected_name, duration_ms=args.window_ms)
        meta["window"] = {"start": start, "end": end, "reports": len(advs),
                          "primary": len(verdict.primary), "scanResponses": verdict.scan_responses}

        # 3. Restore golden and confirm B sees it again.
        restore_uart = run_golden(port_a, esptool_log)
        meta["restoreUart"] = strip_ts(restore_uart)
        meta["goldenRestored"] = golden_seen(scanner, f"{args.job}-ctl-post", dut, control)

        excerpt = "\n".join(strip_ts(uart))[-1500:]
        result.update(outcome=verdict.outcome, flashedSha256=flashed_sha, boards=boards,
                      control={"goldenBeaconSeen": True},
                      capture={"startedAt": started_at.isoformat(timespec="milliseconds").replace("+00:00", "Z"),
                               "durationMs": args.window_ms, "primaryPackets": verdict.primary},
                      uart={"excerpt": excerpt}, finding={"code": verdict.code, "detail": verdict.detail})
    except hw.BenchError as err:
        result.update(outcome="INFRA_ERROR", finding={"code": err.code, "detail": err.detail}, boards=boards,
                      control={"goldenBeaconSeen": bool(any(v.get("goldenPackets") for v in control.values()))})
        if uart:
            result["uart"] = {"excerpt": "\n".join(strip_ts(uart))[-1500:]}
    finally:
        if scanner:
            scanner.close()
        (out / "scanner.log").write_text("\n".join(scanner_raw) + "\n", encoding="utf-8")
        (out / "uart-a.log").write_text("\n".join(uart) + "\n", encoding="utf-8")
        (out / "esptool.log").write_text("\n".join(esptool_log) + "\n", encoding="utf-8")
        (out / "control.json").write_text(json.dumps(control, indent=2) + "\n", encoding="utf-8")
        (out / "meta.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
        (out / "result.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")

    f = result["finding"]
    print(json.dumps({"job": args.job, "variant": args.variant, "outcome": result["outcome"], "code": f["code"],
                      "detail": f["detail"], "flashedSha256": flashed_sha,
                      "goldenRestored": meta.get("goldenRestored"), "evidence": str(out.relative_to(REPO))}, indent=2))
    return 3 if result["outcome"] == "INFRA_ERROR" else 0


if __name__ == "__main__":
    sys.exit(main())
