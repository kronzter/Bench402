"""Bench hardware access: board pinning, scanner protocol, flashing, DUT UART."""

from __future__ import annotations

import hashlib
import json
import pathlib
import re
import subprocess
import sys
import threading
import time

import serial
from serial.tools import list_ports

HERE = pathlib.Path(__file__).resolve().parent
FIRMWARE = HERE.parent
CONFIG = json.loads((HERE / "bench.json").read_text(encoding="utf-8"))
BAUD = 115200


class BenchError(RuntimeError):
    """Infrastructure failure; carries a bench v1 INFRA_ERROR finding code."""

    def __init__(self, code: str, detail: str):
        super().__init__(f"{code}: {detail}")
        self.code, self.detail = code, detail


def port_for(bridge_serial: str, missing_code: str = "BOARD_ID_MISMATCH") -> str:
    """Resolve a board by its USB-to-UART bridge serial, never by COM number."""
    hits = [p.device for p in list_ports.comports() if (p.serial_number or "").upper() == bridge_serial.upper()]
    if len(hits) != 1:
        raise BenchError(missing_code, f"bridge {bridge_serial[:8]}... found on {hits or 'no port'}")
    return hits[0]


def open_quiet(port: str) -> serial.Serial:
    """Open without toggling DTR/RTS, so opening the port does not reset the board."""
    s = serial.Serial()
    s.port, s.baudrate, s.timeout = port, BAUD, 0.1
    s.dtr = False
    s.rts = False
    s.open()
    return s


def reset_board(s: serial.Serial) -> None:
    """Pulse EN through RTS with IO0 (DTR) released: a normal boot into the app."""
    s.dtr = False
    s.rts = True
    time.sleep(0.1)
    s.rts = False


def sha256_file(path: pathlib.Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


# ---------------------------------------------------------------- scanner (B)

class Scanner:
    def __init__(self, port: str, raw_log: list[str]):
        self.s = open_quiet(port)
        self.raw = raw_log  # every line received, with host timestamps

    def close(self) -> None:
        self.s.close()

    def _lines(self, deadline: float):
        buf = b""
        while time.monotonic() < deadline:
            chunk = self.s.read(4096)
            if not chunk:
                continue
            buf += chunk
            *lines, buf = buf.split(b"\n")
            for raw in lines:
                text = raw.decode("utf-8", errors="replace").rstrip("\r")
                self.raw.append(f"{time.time():.3f} {text}")
                if text.startswith("{"):
                    try:
                        yield json.loads(text)
                    except json.JSONDecodeError:
                        continue

    def flush(self) -> None:
        time.sleep(0.05)
        self.s.reset_input_buffer()

    def send(self, line: str) -> None:
        self.raw.append(f"{time.time():.3f} > {line}")
        self.s.write(line.encode() + b"\n")

    def request(self, line: str, want: str, timeout: float = 2.0) -> dict:
        self.flush()
        self.send(line)
        for ev in self._lines(time.monotonic() + timeout):
            if ev.get("ev") == want:
                return ev
            if ev.get("ev") == "error":
                raise BenchError("SCANNER_UNAVAILABLE", f"scanner error: {ev.get('msg')}")
        raise BenchError("SCANNER_UNAVAILABLE", f"no {want!r} reply to {line!r}")

    def self_report(self) -> dict:
        rep = self.request("self_report", "self")
        if not rep.get("ready"):
            raise BenchError("SCANNER_UNAVAILABLE", "scanner radio not ready")
        return rep

    def scan(self, window_id: str, ms: int, addr: str | None = None) -> tuple[dict, list[dict], dict]:
        """One bounded window. Returns (window_start, adv events, window_end)."""
        self.flush()
        self.send(f"scan {window_id} {ms}" + (f" {addr}" if addr else ""))
        start, advs = None, []
        for ev in self._lines(time.monotonic() + ms / 1000 + 3):
            kind = ev.get("ev")
            if kind == "error":
                raise BenchError("SCANNER_UNAVAILABLE", f"scanner error: {ev.get('msg')}")
            if ev.get("id") != window_id:
                continue  # never count output from another window
            if kind == "window_start":
                start = ev
            elif kind == "adv" and start:
                advs.append(ev)
            elif kind == "window_end":
                if not start:
                    break
                return start, advs, ev
        raise BenchError("CAPTURE_INTERRUPTED", f"window {window_id} did not complete")


# ---------------------------------------------------------------- DUT (A)

APP_OFFSET = "0x10000"


def flash(port: str, build_dir: pathlib.Path, log: list[str], app: pathlib.Path | None = None) -> None:
    """Write bootloader, partition table and app from build_dir/flash_args; no reset afterwards.

    With app, that file replaces the build's own app at APP_OFFSET (bootloader and partition
    table still come from build_dir)."""
    if app is None:
        write_args = ["@flash_args"]
    else:
        tokens = (build_dir / "flash_args").read_text(encoding="utf-8").split()
        write_args = [str(app.resolve()) if i and tokens[i - 1] == APP_OFFSET else t for i, t in enumerate(tokens)]
        if str(app.resolve()) not in write_args:
            raise BenchError("FLASH_FAILED", f"no app entry at {APP_OFFSET} in {build_dir / 'flash_args'}")
    cmd = [sys.executable, "-m", "esptool", "--chip", "esp32s3", "-p", port, "-b", "460800",
           "--before", "default_reset", "--after", "no_reset", "write_flash", *write_args]
    log.append("$ " + " ".join(cmd) + f"   (cwd {build_dir})")
    proc = subprocess.run(cmd, cwd=build_dir, capture_output=True, text=True)
    log.append(proc.stdout + proc.stderr)
    verified = len(re.findall(r"Hash of data verified", proc.stdout))
    if proc.returncode != 0 or verified < 3:
        raise BenchError("FLASH_FAILED", f"esptool exit {proc.returncode}, {verified}/3 regions verified")


class UartTap:
    """Record A's console in the background from just before reset."""

    def __init__(self, port: str):
        self.s = open_quiet(port)
        self.lines: list[str] = []
        self._stop = threading.Event()
        self._t = threading.Thread(target=self._run, daemon=True)

    def _run(self) -> None:
        buf = b""
        while not self._stop.is_set():
            buf += self.s.read(4096)
            *lines, buf = buf.split(b"\n")
            for raw in lines:
                self.lines.append(f"{time.time():.3f} {raw.decode('utf-8', errors='replace').rstrip()}")

    def start_and_reset(self) -> None:
        self.s.reset_input_buffer()
        self._t.start()
        reset_board(self.s)

    def stop(self) -> list[str]:
        """Safe to call whether or not start_and_reset() ran or succeeded; always releases the port."""
        self._stop.set()
        try:
            if self._t.ident is not None:
                self._t.join(timeout=1)
        finally:
            self.s.close()
        return self.lines
