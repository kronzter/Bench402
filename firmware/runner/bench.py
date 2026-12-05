"""bench402 runner: the bench v1 CLI on the physical bench (milestone 2).

    python firmware/runner/bench.py health
    python firmware/runner/bench.py run --job <id> --recipe ble.adv --image <app.bin> --expected-name <name>

Same flags and stdout contract as scripts/mock-bench.sh: exactly one JSON object on stdout,
diagnostics on stderr. Exit 0 whenever a record is printed (PASS, FAIL, INFRA_ERROR, BUSY,
health), 2 for bad arguments or an image that fails admission (nothing printed, bench untouched),
1 only for a runner bug.

One job at a time (OS-released file lock). A job ID is claimed on disk before anything is
flashed, so a retry re-emits the stored record instead of flashing again.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import pathlib
import re
import subprocess
import sys

import filelock
import serial

import hw
import job

HERE = pathlib.Path(__file__).resolve().parent
STATE_DIR = pathlib.Path(os.environ.get("BENCH402_STATE", HERE / "state"))
APPROVED = json.loads((HERE / "approved.json").read_text(encoding="utf-8"))
JOB_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}")
# Job ids name directories; these names cannot be files on Windows (with or without an extension).
WINDOWS_RESERVED = re.compile(r"(?i)CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9]")
WINDOW_MS = 5000  # constant for the ble.adv recipe
APP_PARTITION_BYTES = 0x100000  # 1 MB factory partition; partition table identical in all three builds


class Rejected(Exception):
    """Image failed admission; the bench is not touched."""


class UsageError(Exception):
    pass


class _Parser(argparse.ArgumentParser):
    def error(self, message):
        raise UsageError(message)


def admit(image: pathlib.Path, approved: dict | None = None) -> str:
    """Free static check: a valid ESP32-S3 app image that fits and is on the approved list."""
    try:
        return _admit(image, approved)
    except Rejected:
        raise
    except Exception as exc:  # unreadable file, esptool missing, ...: still a rejection, never a traceback
        raise Rejected(f"{image}: {type(exc).__name__}: {exc}") from exc


def _admit(image: pathlib.Path, approved: dict | None) -> str:
    approved = APPROVED if approved is None else approved
    if not image.is_file():
        raise Rejected(f"{image}: no such file")
    size = image.stat().st_size
    if size > APP_PARTITION_BYTES:
        raise Rejected(f"{image}: {size} bytes exceeds the {APP_PARTITION_BYTES}-byte app partition")
    proc = subprocess.run([sys.executable, "-m", "esptool", "--chip", "esp32s3", "image_info", "--version", "2",
                           str(image)], capture_output=True, text=True)
    info = proc.stdout + proc.stderr
    if proc.returncode != 0:
        last = info.strip().splitlines()[-1] if info.strip() else f"esptool exit {proc.returncode}"
        raise Rejected(f"{image}: not an ESP app image ({last})")
    for needle in ("Chip ID: 9 (ESP32-S3)", "Checksum: ", "Validation hash: "):
        if needle not in info:
            raise Rejected(f"{image}: image_info lacks {needle.strip()!r}")
    if re.search(r"^(Checksum|Validation hash):.*\(invalid\)", info, re.M) or "(valid)" not in info:
        raise Rejected(f"{image}: checksum or validation hash invalid")
    sha = hashlib.sha256(image.read_bytes()).hexdigest()
    if sha not in approved:
        raise Rejected(f"{image}: sha256 {sha} is not on the approved list")
    return sha


def request_record(job_id: str, recipe: str, image_sha: str, expected_name: str) -> dict:
    return {"jobId": job_id, "recipe": recipe, "imageSha256": image_sha, "expectedName": expected_name}


def _base(args) -> dict:
    return {"version": 1, "source": "hardware", "command": "run", "jobId": args.job, "recipe": args.recipe,
            "expectedName": args.expected_name}


def _write_json(path: pathlib.Path, obj: dict) -> str:
    text = json.dumps(obj, separators=(",", ":"))
    tmp = path.with_suffix(".tmp")
    tmp.write_text(text + "\n", encoding="utf-8")
    os.replace(tmp, path)  # readers never see a half-written record
    return text


def _health(state_dir: pathlib.Path, probe, err) -> dict:
    rec = {"version": 1, "source": "hardware", "command": "health", "benchId": hw.CONFIG["benchId"]}
    try:
        with filelock.FileLock(str(state_dir / "bench.lock"), timeout=0):
            try:
                ok, reason = probe()
            except Exception as exc:  # any probe failure means the bench is not usable now
                ok, reason = False, f"{type(exc).__name__}: {exc}"
    except filelock.Timeout:
        print("health: a job holds the bench lock", file=err)
        return dict(rec, status="BUSY")
    print(f"health: {reason}", file=err)
    return dict(rec, status="READY" if ok else "UNAVAILABLE")


_CLAIMED = "claimed"  # request.json exists, result.json does not


def _sha_or_none(image: pathlib.Path) -> str | None:
    try:
        return hw.sha256_file(image)
    except OSError:
        return None


def _run(args, state_dir: pathlib.Path, runner, admit_fn, recover, err) -> tuple[int, str | None]:
    image = pathlib.Path(args.image)
    job_dir = state_dir / "jobs" / args.job

    def stored(sha: str | None):
        """None: job id unused. (code, line): answer now. _CLAIMED: started earlier, never finished."""
        req_path, res_path = job_dir / "request.json", job_dir / "result.json"
        if not req_path.exists():
            return None
        try:
            prior = json.loads(req_path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            print(f"job {args.job}: stored job state is unreadable ({exc}); job ids are single-use", file=err)
            return 2, None
        if prior != request_record(args.job, args.recipe, sha, args.expected_name):
            print(f"job {args.job} already exists with a different request; job ids are single-use", file=err)
            return 2, None
        if res_path.exists():
            print(f"job {args.job}: re-emitting the stored result, bench not touched", file=err)
            return 0, res_path.read_text(encoding="utf-8").strip()
        return _CLAIMED

    # A finished job is answered from disk: no admission, no lock, no hardware.
    early = stored(_sha_or_none(image))
    if isinstance(early, tuple):
        return early
    try:
        sha = admit_fn(image)
    except Rejected as exc:
        print(f"rejected: {exc}", file=err)
        return 2, None
    try:
        lock = filelock.FileLock(str(state_dir / "bench.lock"), timeout=0)
        lock.acquire()
    except filelock.Timeout:
        busy = dict(_base(args), outcome="BUSY",
                    finding={"code": "BENCH_BUSY", "detail": "Another job holds the bench; nothing was flashed."})
        return 0, json.dumps(busy, separators=(",", ":"))
    try:
        again = stored(sha)
        if isinstance(again, tuple):
            return again
        if again == _CLAIMED:
            # The runner died mid-job. Never flash this job again; put golden back on A instead.
            print(f"job {args.job}: interrupted earlier; {recover()}", file=err)
            result = dict(_base(args), outcome="INFRA_ERROR",
                          finding={"code": "CAPTURE_INTERRUPTED",
                                   "detail": "An earlier attempt of this job stopped before completing; "
                                             "the image is not flashed again."})
            return 0, _write_json(job_dir / "result.json", result)
        job_dir.mkdir(parents=True, exist_ok=True)
        _write_json(job_dir / "request.json", request_record(args.job, args.recipe, sha, args.expected_name))
        phases = job_dir / "phases.log"

        def phase(name: str) -> None:
            try:
                with phases.open("a", encoding="utf-8") as f:
                    f.write(name + "\n")
            except OSError as exc:
                print(f"warning: phase {name} not logged: {exc}", file=err)

        phase("CLAIMED")
        try:
            result = runner(args.job, image, args.expected_name, WINDOW_MS, job_dir, phase=phase, admitted_sha=sha)
        except Exception as exc:  # run_job maps its own faults; anything left is still a lab failure
            result = dict(_base(args), outcome="INFRA_ERROR",
                          finding={"code": "CAPTURE_INTERRUPTED", "detail": f"{type(exc).__name__}: {exc}"})
        line = _write_json(job_dir / "result.json", result)
        phase("DONE " + result["outcome"])
        return 0, line
    finally:
        lock.release()


def main(argv=None, *, state_dir: pathlib.Path | None = None, runner=None, probe=None, admit=None,
         recover=None, out=None, err=None) -> int:
    out, err = out or sys.stdout, err or sys.stderr
    state_dir = state_dir or STATE_DIR
    parser = _Parser(prog="bench.py", add_help=False)
    sub = parser.add_subparsers(dest="cmd", parser_class=_Parser)
    sub.add_parser("health", add_help=False)
    run_p = sub.add_parser("run", add_help=False)
    for flag in ("--job", "--recipe", "--image", "--expected-name"):
        run_p.add_argument(flag, required=True)
    try:
        args = parser.parse_args(argv)
        if args.cmd is None:
            raise UsageError("missing command")
        if args.cmd == "run":
            if not JOB_RE.fullmatch(args.job):
                raise UsageError("job id must match ^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
            if WINDOWS_RESERVED.fullmatch(args.job.split(".")[0]):
                raise UsageError("job id is a reserved Windows device name (CON, NUL, COM1, ...)")
            if args.recipe != "ble.adv":
                raise UsageError("only recipe ble.adv is supported")
            if not args.expected_name or not args.image:
                raise UsageError("--expected-name and --image must be non-empty")
    except UsageError as exc:
        print(f"bench.py: {exc}\nUsage: bench.py health | run --job <id> --recipe ble.adv --image <app.bin> "
              "--expected-name <name>", file=err)
        return 2

    state_dir.mkdir(parents=True, exist_ok=True)
    if args.cmd == "health":
        print(json.dumps(_health(state_dir, probe or job.health_probe, err), separators=(",", ":")), file=out)
        return 0
    code, line = _run(args, state_dir, runner or job.run_job, admit or globals()["admit"],
                      recover or job.restore_golden, err)
    if line is not None:
        print(line, file=out)
    return code


if __name__ == "__main__":
    sys.exit(main())
