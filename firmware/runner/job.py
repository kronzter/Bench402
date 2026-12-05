"""One ble.adv job on the physical bench, shared by bench.py (M2) and capture_1a.py (1A).

Sequence: golden control seen by B -> flash + verify the job image on A (flashing replaces
golden, so no golden packet can fall inside the window) -> open A's UART, reset A, open one
bounded window on B filtered to A's address -> decode primary payloads -> restore golden and
confirm B sees it again.

run_job() always returns a bench v1 run record (PASS, FAIL or INFRA_ERROR) and writes raw
scanner, UART and esptool logs plus control.json and meta.json into job_dir.
"""

from __future__ import annotations

import datetime as dt
import json
import pathlib
import shutil
import sys
import time

import serial

import adv
import hw

REPO = hw.FIRMWARE.parent
GOLDEN_BUILD = hw.FIRMWARE / "golden" / "build"
CONTROL_MS = 3000
HEALTH_CONTROL_MS = 1000
BOOT_SETTLE_S = 1.5
EXCERPT_CHARS = 1500


def golden_seen(scanner: hw.Scanner, window_id: str, dut: str, log: dict, ms: int = CONTROL_MS) -> bool:
    start, advs, end = scanner.scan(window_id, ms, dut)
    marker = hw.CONFIG["goldenMarkerHex"]
    hits = [a for a in advs if a["kind"] in adv.PRIMARY_KINDS and marker in a["data"].lower()]
    log[window_id] = {"start": start, "end": end, "packets": len(advs), "goldenPackets": len(hits),
                      "sample": hits[0] if hits else None}
    return bool(hits)


def run_golden(port: str, esptool_log: list[str]) -> list[str]:
    hw.flash(port, GOLDEN_BUILD, esptool_log)
    tap = hw.UartTap(port)
    try:
        tap.start_and_reset()
        time.sleep(BOOT_SETTLE_S)
    finally:
        lines = tap.stop()
    return lines


def stage_image(image: pathlib.Path, job_dir: pathlib.Path, admitted_sha: str) -> pathlib.Path:
    """Copy the admitted image into the job and flash only that copy, so the file cannot change
    between admission and flashing."""
    job_dir.mkdir(parents=True, exist_ok=True)
    staged = job_dir / "image.bin"
    shutil.copyfile(image, staged)
    sha = hw.sha256_file(staged)
    if sha != admitted_sha:
        raise hw.BenchError("FLASH_FAILED", f"image changed after admission (now {sha}); nothing was flashed")
    return staged


def restore_golden() -> str:
    """Best-effort: put golden back on A (needs only A). Used after an interrupted job."""
    log: list[str] = []
    try:
        port_a = hw.port_for(hw.CONFIG["dut"]["bridgeSerial"])
        uart = run_golden(port_a, log)
        ok = any("golden beacon advertising" in l for l in uart)
        return "golden flashed and verified on A" + ("" if ok else ", but A printed no golden banner")
    except Exception as exc:  # recovery must never stop the record from being written
        return f"golden restore failed: {type(exc).__name__}: {exc}"


def strip_ts(lines: list[str]) -> list[str]:
    return [l.split(" ", 1)[1] if " " in l else "" for l in lines]


def boards_record() -> dict:
    cfg = hw.CONFIG
    return {"benchId": cfg["benchId"], "dutSerialId": cfg["dut"]["bridgeSerial"],
            "instrumentSerialId": cfg["instrument"]["bridgeSerial"], "dutAddress": cfg["dut"]["bleAddress"]}


def ports() -> tuple[str, str]:
    cfg = hw.CONFIG
    return (hw.port_for(cfg["dut"]["bridgeSerial"]),
            hw.port_for(cfg["instrument"]["bridgeSerial"], missing_code="SCANNER_UNAVAILABLE"))


def health_probe() -> tuple[bool, str]:
    """Both boards present, scanner ready, golden beacon from A seen now. Touches no firmware."""
    port_a, port_b = ports()
    raw: list[str] = []
    scanner = hw.Scanner(port_b, raw)
    try:
        scanner.self_report()
        if not golden_seen(scanner, "health", hw.CONFIG["dut"]["bleAddress"], {}, HEALTH_CONTROL_MS):
            return False, f"golden beacon from A not seen in {HEALTH_CONTROL_MS} ms"
        return True, f"A on {port_a}, B on {port_b}, golden beacon seen"
    finally:
        scanner.close()


# Which INFRA code a serial/OS error maps to, by the stage it happened in.
_STAGE_CODE = {"setup": "SCANNER_UNAVAILABLE", "control": "SCANNER_UNAVAILABLE", "flash": "FLASH_FAILED",
               "capture": "CAPTURE_INTERRUPTED", "restore": "RESTORE_FAILED"}


def run_job(job_id: str, image: pathlib.Path, expected_name: str, window_ms: int,
            job_dir: pathlib.Path, phase=lambda name: None, admitted_sha: str | None = None) -> dict:
    """With admitted_sha, a copy of image whose digest equals it is what gets flashed."""
    cfg = hw.CONFIG
    dut = cfg["dut"]["bleAddress"]
    flashed_sha = admitted_sha or hw.sha256_file(image)
    boards = boards_record()
    scanner_raw: list[str] = []
    esptool_log: list[str] = []
    control: dict = {}
    uart: list[str] = []
    meta: dict = {"job": job_id, "image": str(image), "flashedSha256": flashed_sha, "windowMs": window_ms,
                  "expectedName": expected_name, "timing": {}}
    result: dict = {"version": 1, "source": "hardware", "command": "run", "jobId": job_id,
                    "recipe": "ble.adv", "expectedName": expected_name}
    t_job = time.monotonic()
    stage = "setup"
    scanner = None
    tap = None
    measured = None  # set once the window has been judged
    try:
        try:
            if admitted_sha:
                image = stage_image(image, job_dir, admitted_sha)
            port_a, port_b = ports()
            meta["ports"] = {"A": port_a, "B": port_b}
            scanner = hw.Scanner(port_b, scanner_raw)
            meta["scanner"] = scanner.self_report()

            # 1. Golden control on A, seen by B.
            stage = "control"
            golden_uart = run_golden(port_a, esptool_log)
            meta["goldenUart"] = strip_ts(golden_uart)
            if not any(f"addr={dut}" in l for l in golden_uart):
                raise hw.BenchError("BOARD_ID_MISMATCH", f"golden image on A did not report addr={dut}")
            if not golden_seen(scanner, f"ctl-pre-{int(time.time())}", dut, control):
                raise hw.BenchError("CONTROL_BEACON_MISSING", "B did not see the golden beacon from A before the run")
            phase("GOLDEN_OK")
            meta["timing"]["controlS"] = round(time.monotonic() - t_job, 1)

            # 2. Flash + verify the job image (overwrites golden), then a fresh window.
            stage = "flash"
            t = time.monotonic()
            hw.flash(port_a, GOLDEN_BUILD, esptool_log, app=image)
            phase("FLASHED")
            meta["timing"]["flashS"] = round(time.monotonic() - t, 1)

            stage = "capture"
            scanner.flush()
            tap = hw.UartTap(port_a)
            tap.start_and_reset()
            started_at = dt.datetime.now(dt.timezone.utc)
            window_id = f"cap-{int(time.time())}"  # short: the instrument caps window ids at 64 chars
            meta["captureWindowId"] = window_id
            start, advs, end = scanner.scan(window_id, window_ms, dut)
            uart, tap = tap.stop(), None

            packets = [{"kind": a["kind"], "advertiser": a["addr"], "offsetMs": a["t_us"] // 1000,
                        "payloadHex": a["data"]} for a in advs]
            if any(cfg["goldenMarkerHex"] in p["payloadHex"].lower() for p in packets):
                raise hw.BenchError("CAPTURE_INTERRUPTED", "golden beacon payload appeared inside the job window")
            verdict = adv.judge_capture(packets, dut=dut, expected_name=expected_name, duration_ms=window_ms)
            meta["window"] = {"start": start, "end": end, "reports": len(advs),
                              "primary": len(verdict.primary), "scanResponses": verdict.scan_responses}
            measured = verdict
            phase("OBSERVED")
            result.update(outcome=verdict.outcome, flashedSha256=flashed_sha, boards=boards,
                          control={"goldenBeaconSeen": True},
                          capture={"startedAt": started_at.isoformat(timespec="milliseconds").replace("+00:00", "Z"),
                                   "durationMs": window_ms, "primaryPackets": verdict.primary},
                          uart={"excerpt": "\n".join(strip_ts(uart))[-EXCERPT_CHARS:]},
                          finding={"code": verdict.code, "detail": verdict.detail})

            # 3. Restore golden and confirm B sees it again.
            stage = "restore"
            restore_uart = run_golden(port_a, esptool_log)
            meta["restoreUart"] = strip_ts(restore_uart)
            meta["goldenRestored"] = golden_seen(scanner, f"ctl-post-{int(time.time())}", dut, control)
            if not meta["goldenRestored"]:
                raise hw.BenchError("RESTORE_FAILED", "B did not see the golden beacon after restoring A")
            phase("RESTORED")
        except hw.BenchError:
            raise
        except Exception as exc:  # serial faults, unplugs, malformed instrument output: never a traceback
            raise hw.BenchError(_STAGE_CODE[stage], f"{type(exc).__name__} during {stage}: {exc}") from exc
    except hw.BenchError as err:
        code = err.code
        if stage == "restore" and code != "RESTORE_FAILED":
            code = "RESTORE_FAILED"  # any failure while restoring golden leaves the bench in an unknown state
        meta["goldenRestored"] = meta.get("goldenRestored", False) if stage == "restore" else None
        infra = {k: v for k, v in result.items() if k not in ("outcome", "finding")}
        infra.update(outcome="INFRA_ERROR", finding={"code": code, "detail": err.detail}, boards=boards,
                     control={"goldenBeaconSeen": bool(any(v.get("goldenPackets") for v in control.values()))})
        if measured is not None:
            infra["flashedSha256"] = flashed_sha
            meta["measuredOutcome"] = {"outcome": measured.outcome, "code": measured.code}
        if uart:
            infra["uart"] = {"excerpt": "\n".join(strip_ts(uart))[-EXCERPT_CHARS:]}
        result = infra
    finally:
        if tap is not None:  # capture aborted: keep whatever A printed and release its port
            try:
                uart = tap.stop()
            except Exception:
                uart = list(tap.lines)
            if result.get("outcome") == "INFRA_ERROR" and uart:
                result["uart"] = {"excerpt": "\n".join(strip_ts(uart))[-EXCERPT_CHARS:]}
        if stage in ("flash", "capture") and result.get("outcome") == "INFRA_ERROR" and meta.get("ports"):
            # A may be left on the job image. Put golden back (needs only A) so health can recover
            # once the fault is fixed; the record stays INFRA_ERROR either way.
            try:
                meta["restoreUart"] = strip_ts(run_golden(meta["ports"]["A"], esptool_log))
                meta["bestEffortRestore"] = "golden flashed and verified on A"
            except Exception as exc:
                meta["bestEffortRestore"] = f"failed: {type(exc).__name__}: {exc}"
        if scanner:
            try:
                scanner.close()
            except (serial.SerialException, OSError):
                pass
        meta["timing"]["totalS"] = round(time.monotonic() - t_job, 1)
        # Raw logs are evidence, but losing one must not lose the record itself.
        for name, text in (("scanner.log", "\n".join(scanner_raw)), ("uart-a.log", "\n".join(uart)),
                           ("esptool.log", "\n".join(esptool_log)), ("control.json", json.dumps(control, indent=2)),
                           ("meta.json", json.dumps(meta, indent=2))):
            try:
                job_dir.mkdir(parents=True, exist_ok=True)
                (job_dir / name).write_text(text + "\n", encoding="utf-8")
            except OSError as exc:
                print(f"warning: could not write {job_dir / name}: {exc}", file=sys.stderr)
    return result
