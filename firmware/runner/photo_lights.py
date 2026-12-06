"""Drive all Board A and Board B LED states for still photography and B-roll on P1's bench host.

Run from the repo root with P1's ESP-IDF Python environment, e.g. on Windows:
    C:\\Users\\harsh\\.espressif\\python_env\\idf5.5_py3.11_env\\Scripts\\python.exe firmware\\runner\\photo_lights.py

Always acquires firmware/runner/state/bench.lock (non-blocking) so it never collides with
live lab jobs, and always restores firmware/golden/build on Board A before exiting.
"""

from __future__ import annotations

import argparse
import json
import pathlib
import sys
import threading
import time

HERE = pathlib.Path(__file__).resolve().parent
FIRMWARE = HERE.parent
REPO = FIRMWARE.parent
STATE_DIR = HERE / "state"
DEFAULT_EXAMPLE_DIR = FIRMWARE / "example"
DEFAULT_EXAMPLE_BIN = DEFAULT_EXAMPLE_DIR / "build" / "ble-sensor-demo.bin"
PRE_LED_BUGGY_BIN = FIRMWARE / "approved" / "buggy.bin"

SCAN_SLICE_MS = 45_000  # scanner.c caps a single scan window at MAX_WINDOW_MS = 60_000

SCENES = (
    "idle",
    "control-scan",
    "measure",
    "dut-idle",
    "b-boot-red",
    "a-off",
)


def find_example_app(explicit: str | None = None) -> pathlib.Path | None:
    """Locate an example firmware .bin with BOARD_LED_ADVERTISING (solid yellow LED)."""
    if explicit:
        p = pathlib.Path(explicit)
        if not p.is_file():
            raise FileNotFoundError(f"--app not found: {p}")
        return p
    if DEFAULT_EXAMPLE_BIN.is_file():
        return DEFAULT_EXAMPLE_BIN

    builds_dir = STATE_DIR / "builds"
    if builds_dir.is_dir():
        candidates: list[tuple[float, pathlib.Path]] = []
        for img in builds_dir.glob("*/image.bin"):
            res = img.parent / "result.json"
            if res.is_file():
                try:
                    data = json.loads(res.read_text(encoding="utf-8"))
                    if data.get("status") != "ADMITTED":
                        continue
                except (OSError, ValueError):
                    pass
            candidates.append((img.stat().st_mtime, img))
        if candidates:
            candidates.sort(reverse=True)
            return candidates[0][1]
    return None


def compile_example_app() -> pathlib.Path:
    """Compile firmware/example using bench.json's idfPath / IDF_PATH."""
    import bench
    import build
    import hw

    _, _, idf_path = bench.example_config(hw.CONFIG.get("example"))
    if not idf_path:
        raise RuntimeError("IDF_PATH is not set and bench.json example.idfPath is missing")
    print(f"Building {DEFAULT_EXAMPLE_DIR} with ESP-IDF ({idf_path})...")
    rc, out = build.idf_compile(DEFAULT_EXAMPLE_DIR, idf_path)
    if rc != 0 or not DEFAULT_EXAMPLE_BIN.is_file():
        tail = "\n".join(out.strip().splitlines()[-15:]) if out else f"exit {rc}"
        raise RuntimeError(f"idf.py build failed ({rc}):\n{tail}")
    return DEFAULT_EXAMPLE_BIN


class BlueScanHold:
    """Keep Board B's status LED solid blue until stopped by looping bounded scan windows."""

    def __init__(self, scanner, dut_addr: str | None = None):
        self._scanner = scanner
        self._dut_addr = dut_addr
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, daemon=True)

    def start(self) -> None:
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._thread.is_alive():
            self._thread.join(timeout=3.0)

    def _run(self) -> None:
        idx = 0
        buf = b""
        while not self._stop.is_set():
            idx += 1
            wid = f"photo-{idx}"
            cmd = f"scan {wid} {SCAN_SLICE_MS}" + (f" {self._dut_addr}" if self._dut_addr else "")
            self._scanner.flush()
            self._scanner.send(cmd)
            buf = b""
            deadline = time.monotonic() + SCAN_SLICE_MS / 1000.0 + 2.0
            sent_stop = False
            window_done = False
            while time.monotonic() < deadline and not window_done:
                if self._stop.is_set() and not sent_stop:
                    self._scanner.send("stop")
                    sent_stop = True
                chunk = self._scanner.s.read(4096)
                if not chunk:
                    continue
                buf += chunk
                *lines, buf = buf.split(b"\n")
                for raw in lines:
                    text = raw.decode("utf-8", errors="replace").rstrip("\r")
                    self._scanner.raw.append(f"{time.time():.3f} {text}")
                    if not text.startswith("{"):
                        continue
                    try:
                        ev = json.loads(text)
                    except json.JSONDecodeError:
                        continue
                    if ev.get("ev") == "error":
                        print(f"  warning: scanner returned {ev.get('msg')}", file=sys.stderr)
                        window_done = True
                        break
                    if ev.get("id") == wid and ev.get("ev") == "window_end":
                        window_done = True
                        break
            if sent_stop:
                break


def _wait_step(prompt: str, hold_s: float | None) -> None:
    if hold_s is not None:
        print(f"{prompt} [holding {hold_s:.1f}s — Ctrl+C to abort]")
        time.sleep(hold_s)
        return
    input(f"{prompt} [press Enter for next]")


def _flash_and_boot(port_a: str, app_bin: pathlib.Path | None, label: str) -> None:
    import hw
    import job

    log: list[str] = []
    if app_bin is None:
        print(f"Flashing golden firmware to Board A ({port_a})...")
        lines = job.run_golden(port_a, log)
    else:
        print(f"Flashing {label} ({app_bin.name}) to Board A ({port_a})...")
        hw.flash(port_a, job.GOLDEN_BUILD, log, app=app_bin)
        tap = hw.UartTap(port_a)
        try:
            tap.start_and_reset()
            time.sleep(job.BOOT_SETTLE_S)
        finally:
            lines = tap.stop()
    tail = [line.split(" ", 1)[1] for line in lines[-4:] if " " in line]
    if tail:
        print("  A UART:", " | ".join(tail))


def run_scene(scene: str, *, port_a: str, port_b: str, example_bin: pathlib.Path | None, hold_s: float | None,
              dut_addr: str) -> None:
    import hw

    if scene == "idle":
        print("\n=== SCENE: idle | A = GREEN heartbeat (golden) | B = GREEN heartbeat (idle) ===")
        print("Tip: Green flashes 100 ms every 2 s. Shoot 4K60 video / burst or a 1.5-2 s exposure.")
        _flash_and_boot(port_a, None, "golden")
        _wait_step("Shoot Board A (green pulse) + Board B (green pulse).", hold_s)
        return

    if scene == "control-scan":
        print("\n=== SCENE: control-scan | A = GREEN heartbeat | B = SOLID BLUE (control scan) ===")
        _flash_and_boot(port_a, None, "golden")
        raw: list[str] = []
        scanner = hw.Scanner(port_b, raw)
        hold = BlueScanHold(scanner, dut_addr=dut_addr)
        try:
            scanner.self_report()
            hold.start()
            _wait_step("Board B is SOLID BLUE (Board A green pulse). Shoot now.", hold_s)
        finally:
            hold.stop()
            scanner.close()
        return

    if scene == "measure":
        if example_bin is None:
            raise RuntimeError(
                "No example firmware .bin found for solid yellow LED. Pass --app <path> or --build."
            )
        print("\n=== SCENE: measure (HERO SHOT) | A = SOLID YELLOW (DUT) | B = SOLID BLUE (scan) ===")
        print("Used for both BUGGY FAIL and REPAIRED PASS shots in DEMO_SCRIPT.md.")
        _flash_and_boot(port_a, example_bin, "example")
        raw = []
        scanner = hw.Scanner(port_b, raw)
        hold = BlueScanHold(scanner, dut_addr=dut_addr)
        try:
            scanner.self_report()
            hold.start()
            _wait_step("Board A is SOLID YELLOW and Board B is SOLID BLUE. Shoot now.", hold_s)
        finally:
            hold.stop()
            scanner.close()
        return

    if scene == "dut-idle":
        if example_bin is None:
            raise RuntimeError(
                "No example firmware .bin found for solid yellow LED. Pass --app <path> or --build."
            )
        print("\n=== SCENE: dut-idle | A = SOLID YELLOW (DUT) | B = GREEN heartbeat (idle) ===")
        _flash_and_boot(port_a, example_bin, "example")
        _wait_step("Board A is SOLID YELLOW and Board B is GREEN heartbeat. Shoot now.", hold_s)
        return

    if scene == "b-boot-red":
        print("\n=== SCENE: b-boot-red | B = RED blink (radio not ready during ~0.5 s boot) ===")
        print("Start 60fps video or burst mode before triggering reset.")
        while True:
            s = hw.open_quiet(port_b)
            try:
                hw.reset_board(s)
            finally:
                s.close()
            if hold_s is not None:
                time.sleep(hold_s)
                break
            ans = input("Triggered Board B reset (brief RED blink). Type 'r' + Enter to pulse again, or Enter to continue: ")
            if ans.strip().lower() != "r":
                break
        return

    if scene == "a-off":
        if not PRE_LED_BUGGY_BIN.is_file():
            raise RuntimeError(f"Pre-LED binary not found at {PRE_LED_BUGGY_BIN}")
        print("\n=== SCENE: a-off | A = RGB OFF (red PWR LED only, pre-LED buggy.bin) | B = GREEN heartbeat ===")
        _flash_and_boot(port_a, PRE_LED_BUGGY_BIN, "pre-LED buggy.bin")
        _wait_step("Board A RGB LED is OFF (red PWR LED only), Board B is GREEN heartbeat. Shoot now.", hold_s)
        return

    raise ValueError(f"Unknown scene: {scene}")


def parse_args(argv=None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Hold Board A and Board B LED states for still photos and B-roll on P1's laptop.",
    )
    parser.add_argument(
        "--scene",
        choices=("all", *SCENES),
        default="all",
        help="Which LED scene to hold (default: all, walking through each interactively).",
    )
    parser.add_argument(
        "--app",
        help="Optional path to an example app .bin (with BOARD_LED_ADVERTISING solid yellow LED).",
    )
    parser.add_argument(
        "--build",
        action="store_true",
        help="Compile firmware/example via ESP-IDF if no example .bin is found.",
    )
    parser.add_argument(
        "--hold-s",
        type=float,
        default=None,
        help="Hands-free seconds to hold each scene instead of waiting for Enter (useful when shooting solo).",
    )
    parser.add_argument(
        "--no-restore",
        action="store_true",
        help="Skip restoring golden firmware on Board A at exit (not recommended for live bench readiness).",
    )
    return parser.parse_args(argv)


def main(argv=None) -> int:
    args = parse_args(argv)
    if args.hold_s is not None and args.hold_s <= 0:
        print("--hold-s must be positive", file=sys.stderr)
        return 2

    try:
        import filelock
        import hw
        import job
    except ImportError as exc:
        print(
            f"Missing dependency ({exc}). Run with P1's ESP-IDF Python environment, e.g.:\n"
            r"  C:\Users\harsh\.espressif\python_env\idf5.5_py3.11_env\Scripts\python.exe firmware\runner\photo_lights.py",
            file=sys.stderr,
        )
        return 2

    example_bin = find_example_app(args.app)
    if example_bin is None and args.build:
        example_bin = compile_example_app()

    STATE_DIR.mkdir(parents=True, exist_ok=True)
    try:
        lock = filelock.FileLock(str(STATE_DIR / "bench.lock"), timeout=0)
        lock.acquire()
    except filelock.Timeout:
        print("Bench is BUSY (another job holds state/bench.lock). Stop status/worker or wait for the job to finish.", file=sys.stderr)
        return 1

    port_a = None
    try:
        port_a, port_b = job.ports()
        dut_addr = hw.CONFIG["dut"]["bleAddress"]
        print(f"Found Board A on {port_a}, Board B on {port_b} (DUT BLE {dut_addr}).")
        print(f"Example app .bin: {example_bin or '(none found — yellow scenes require --app or --build)'}")

        scenes = list(SCENES) if args.scene == "all" else [args.scene]
        for scene in scenes:
            run_scene(scene, port_a=port_a, port_b=port_b, example_bin=example_bin,
                      hold_s=args.hold_s, dut_addr=dut_addr)
        return 0
    except KeyboardInterrupt:
        print("\nInterrupted; restoring bench state...")
        return 130
    finally:
        if not args.no_restore:
            try:
                print("\nRestoring golden firmware on Board A...")
                print(" ", job.restore_golden())
            except Exception as exc:
                print(f"  warning: golden restore failed: {exc}", file=sys.stderr)
        lock.release()


if __name__ == "__main__":
    sys.exit(main())
