"""bench402 runner: the bench v1 CLI on the physical bench (milestone 2).

    python firmware/runner/bench.py health
    python firmware/runner/bench.py run --job <id> --recipe ble.adv --image <app.bin> --expected-name <name>
    python firmware/runner/bench.py build --base <commit> --diff <file.patch>   (milestone 4, see build.py)
    python firmware/runner/bench.py count --since <UTC time>                   (jobs that flashed Board A)

Same flags and stdout contract as scripts/mock-bench.sh: exactly one JSON object on stdout,
diagnostics on stderr. Exit 0 whenever a record is printed (PASS, FAIL, INFRA_ERROR, BUSY,
health), 2 for bad arguments or an image that fails admission (nothing printed, bench untouched),
1 only for a runner bug.

One job at a time (OS-released file lock). A job ID is claimed on disk before anything is
flashed, so a retry re-emits the stored record instead of flashing again.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import pathlib
import re
import subprocess
import sys
import traceback

import filelock
import serial

import build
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


def approved_list(state_dir: pathlib.Path, err=None) -> dict:
    """The committed approved.json plus images the lab built itself (state/admitted.json, D-P1-011).

    The committed file is never edited at runtime; only `bench.py build` writes admitted.json. An
    unreadable list admits only the curated images, so `run` keeps working.
    """
    path = state_dir / "admitted.json"
    built = {}
    if path.is_file():
        try:
            built = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            print(f"warning: {path} unreadable ({exc}); admitting curated images only", file=err or sys.stderr)
        if not isinstance(built, dict):
            built = {}
    return {**{k: v for k, v in built.items() if re.fullmatch(r"[0-9a-f]{64}", k)}, **APPROVED}


def admit(image: pathlib.Path, approved: dict | None = None) -> str:
    """Free static check: a valid ESP32-S3 app image that fits and is on the approved list."""
    sha = check_image(image)
    if sha not in (APPROVED if approved is None else approved):
        raise Rejected(f"{image}: sha256 {sha} is not on the approved list")
    return sha


def check_image(image: pathlib.Path) -> str:
    """A valid ESP32-S3 app image that fits the app partition; returns its sha256."""
    try:
        return _check_image(image)
    except Rejected:
        raise
    except Exception as exc:  # unreadable file, esptool missing, ...: still a rejection, never a traceback
        raise Rejected(f"{image}: {type(exc).__name__}: {exc}") from exc


def _check_image(image: pathlib.Path) -> str:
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
    return hashlib.sha256(image.read_bytes()).hexdigest()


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


def _lab_builder(base: str, diff: bytes, state_dir: pathlib.Path) -> dict:
    """`build` on the real bench host. bench.json `example`: {commit, dir, idfPath}.

    The workspace state/build-work is a detached git worktree of bench402; `dir` is the example inside it
    (e.g. firmware/example) and `commit` the bench402 commit the buyer's diff must be based on.
    """
    commit, project_dir, idf_path = example_config(hw.CONFIG.get("example"))
    return build.build(base, diff, state_dir=state_dir, pinned=commit, workspace=state_dir / "build-work",
                       project_dir=project_dir,
                       compile_fn=lambda project: build.idf_compile(project, idf_path), check_image=check_image)


def example_config(cfg, env=None) -> tuple[str | None, str, str | None]:
    """(commit, dir, idfPath) from bench.json `example`. commit is None (LAB_NOT_CONFIGURED) unless it
    is a full commit id and an IDF path is known, so a config slip never blames the buyer's base."""
    cfg = cfg if isinstance(cfg, dict) else {}
    idf_path = cfg.get("idfPath") or (os.environ if env is None else env).get("IDF_PATH")
    commit = str(cfg.get("commit") or "").strip().lower()
    project_dir = str(cfg.get("dir") or "").replace("\\", "/").strip("/")
    project_dir = "/".join(p for p in project_dir.split("/") if p not in ("", "."))
    ok = re.fullmatch(r"[0-9a-f]{40}", commit) and idf_path
    return (commit if ok else None), project_dir, idf_path


def _since(text: str) -> float:
    if not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z", text):
        raise UsageError("--since must be a UTC time like 2026-12-06T10:00:00Z")
    try:
        return dt.datetime.fromisoformat(text[:-1] + "+00:00").timestamp()
    except ValueError as exc:
        raise UsageError(f"--since: {exc}") from exc


USAGE = ("Usage: bench.py health | run --job <id> --recipe ble.adv --image <app.bin> --expected-name <name>"
         " | build --base <commit> --diff <file.patch> | count --since <UTC time>")


def main(argv=None, *, state_dir: pathlib.Path | None = None, runner=None, probe=None, admit=None,
         recover=None, builder=None, out=None, err=None) -> int:
    out, err = out or sys.stdout, err or sys.stderr
    state_dir = state_dir or STATE_DIR
    parser = _Parser(prog="bench.py", add_help=False)
    sub = parser.add_subparsers(dest="cmd", parser_class=_Parser)
    sub.add_parser("health", add_help=False)
    run_p = sub.add_parser("run", add_help=False)
    for flag in ("--job", "--recipe", "--image", "--expected-name"):
        run_p.add_argument(flag, required=True)
    build_p = sub.add_parser("build", add_help=False)
    for flag in ("--base", "--diff"):
        build_p.add_argument(flag, required=True)
    sub.add_parser("count", add_help=False).add_argument("--since", required=True)
    try:
        args = parser.parse_args(argv)
        if args.cmd is None:
            raise UsageError("missing command")
        if args.cmd == "build":
            if not re.fullmatch(r"[0-9a-f]{40}", args.base):
                raise UsageError("--base must be a full 40-character lowercase commit id")
            try:
                with open(args.diff, "rb") as f:
                    diff = f.read(build.MAX_DIFF_BYTES + 1)  # an oversized diff is rejected, never stored
            except OSError as exc:
                raise UsageError(f"--diff: {exc}") from exc
        if args.cmd == "count":
            since = _since(args.since)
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
        print(f"bench.py: {exc}\n{USAGE}", file=err)
        return 2

    state_dir.mkdir(parents=True, exist_ok=True)
    if args.cmd == "health":
        print(json.dumps(_health(state_dir, probe or job.health_probe, err), separators=(",", ":")), file=out)
        return 0
    if args.cmd == "build":
        try:
            rec = (builder or _lab_builder)(args.base, diff, state_dir)
        except Exception:  # e.g. a malformed bench.json: still a record, never a traceback with no JSON
            traceback.print_exc(file=err)
            rec = {"version": 1, "command": "build", "base": args.base,
                   "diffSha256": hashlib.sha256(diff).hexdigest(), "status": "UNAVAILABLE",
                   "reason": {"code": "LAB_INTERNAL", "detail": "The lab hit an internal error; nothing was admitted."}}
        if "reason" in rec:
            print(f"build {rec['status']}: {rec['reason']['code']}", file=err)
        print(json.dumps(rec, separators=(",", ":")), file=out)
        return 0
    if args.cmd == "count":
        print(json.dumps(dict(build.count(state_dir, since), since=args.since), separators=(",", ":")), file=out)
        return 0
    default_admit = (lambda image: globals()["admit"](image, approved_list(state_dir, err)))
    code, line = _run(args, state_dir, runner or job.run_job, admit or default_admit,
                      recover or job.restore_golden, err)
    if line is not None:
        print(line, file=out)
    return code


if __name__ == "__main__":
    sys.exit(main())
