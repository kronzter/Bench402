"""Tests for the bench CLI (no boards needed). Run from the repo root:

    python -m unittest discover -s firmware/runner -v
"""

import io
import json
import pathlib
import tempfile
import unittest

import filelock
import jsonschema
import serial

import bench
import hw
import job

SCHEMA = json.loads((pathlib.Path(__file__).resolve().parents[2] / "schema" / "bench-v1.schema.json")
                    .read_text(encoding="utf-8"))
VALIDATOR = jsonschema.Draft202012Validator(SCHEMA)

APPROVED = pathlib.Path(__file__).resolve().parents[1] / "approved"
BUGGY = APPROVED / "buggy.bin"
BUGGY_SHA = "517025618dc1329f5cef76d0f81ad21e9f6be087c8cf39beeace1585bb06d58c"


class FakeRunner:
    """Stands in for job.run_job; records every call so tests can prove nothing was flashed."""

    def __init__(self, result=None, exc=None):
        self.calls, self.result, self.exc = [], result, exc

    def __call__(self, job_id, image, expected_name, window_ms, job_dir, phase=None, admitted_sha=None):
        self.calls.append(job_id)
        if self.exc:
            raise self.exc
        return dict(self.result or {"outcome": "FAIL", "finding": {"code": "ADV_NAME_MISSING", "detail": "x"}},
                    version=1, source="hardware", command="run", jobId=job_id, recipe="ble.adv",
                    expectedName=expected_name)


class BenchCliTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.state = pathlib.Path(self.tmp.name)
        self.runner = FakeRunner()

    def tearDown(self):
        self.tmp.cleanup()

    def cli(self, *argv, runner=None, probe=None, admit=None, recover=None):
        out, err = io.StringIO(), io.StringIO()
        self.recovered = []
        code = bench.main(list(argv), state_dir=self.state, runner=runner or self.runner,
                          probe=probe or (lambda: (True, "ok")),
                          admit=admit or (lambda p: BUGGY_SHA),
                          recover=recover or (lambda: self.recovered.append(1) or "golden restored"),
                          out=out, err=err)
        lines = out.getvalue().splitlines()
        self.assertLessEqual(len(lines), 1, "stdout must hold at most one JSON line")
        obj = json.loads(lines[0]) if lines else None
        built_by_cli = obj is not None and (obj.get("command") == "health" or (
            obj.get("outcome") in ("BUSY", "INFRA_ERROR") and "boards" not in obj))
        if built_by_cli:
            errs = [e.message for e in VALIDATOR.iter_errors(obj)]  # records bench.py builds itself
            self.assertEqual(errs, [], obj)
        self.assertEqual(code == 0, obj is not None, "exit 0 exactly when a record is printed")
        return code, obj, err.getvalue()

    def run_args(self, job="job-1", image=str(BUGGY), name="LabSensor"):
        return ("run", "--job", job, "--recipe", "ble.adv", "--image", image, "--expected-name", name)

    # -- arguments ------------------------------------------------------------

    def test_bad_arguments_exit_2_without_json(self):
        for argv in [(), ("bogus",), ("health", "extra"), self.run_args(job="-bad"),
                     self.run_args(job="x" * 129), ("run", "--job", "j", "--recipe", "ble.gatt", "--image",
                                                    str(BUGGY), "--expected-name", "N")]:
            code, obj, _ = self.cli(*argv)
            self.assertEqual((code, obj), (2, None), argv)
        self.assertEqual(self.runner.calls, [])

    def test_admission_rejection_exit_2_and_bench_untouched(self):
        def reject(path):
            raise bench.Rejected("not approved")
        code, obj, err = self.cli(*self.run_args(), admit=reject)
        self.assertEqual((code, obj), (2, None))
        self.assertIn("not approved", err)
        self.assertEqual(self.runner.calls, [])
        self.assertFalse((self.state / "jobs" / "job-1").exists())

    # -- run ------------------------------------------------------------------

    def test_run_prints_runner_result_and_stores_it(self):
        code, obj, _ = self.cli(*self.run_args())
        self.assertEqual(code, 0)
        self.assertEqual((obj["outcome"], obj["jobId"]), ("FAIL", "job-1"))
        stored = (self.state / "jobs" / "job-1" / "result.json").read_text(encoding="utf-8")
        self.assertEqual(json.loads(stored), obj)
        req = json.loads((self.state / "jobs" / "job-1" / "request.json").read_text(encoding="utf-8"))
        self.assertEqual(req["imageSha256"], BUGGY_SHA)

    def test_infra_error_exits_0(self):
        runner = FakeRunner(result={"outcome": "INFRA_ERROR",
                                    "finding": {"code": "SCANNER_UNAVAILABLE", "detail": "x"}})
        code, obj, _ = self.cli(*self.run_args(), runner=runner)
        self.assertEqual((code, obj["outcome"]), (0, "INFRA_ERROR"))

    def test_unexpected_errors_become_infra_error(self):
        for i, exc in enumerate([serial.SerialException("port vanished"), KeyError("t_us"), ValueError("hex")]):
            code, obj, _ = self.cli(*self.run_args(job=f"job-{i}"), runner=FakeRunner(exc=exc))
            self.assertEqual(code, 0, exc)
            self.assertEqual((obj["outcome"], obj["finding"]["code"]), ("INFRA_ERROR", "CAPTURE_INTERRUPTED"))
            self.assertTrue((self.state / "jobs" / f"job-{i}" / "result.json").exists())

    def test_busy_when_lock_held(self):
        (self.state).mkdir(exist_ok=True)
        with filelock.FileLock(str(self.state / "bench.lock")):
            code, obj, _ = self.cli(*self.run_args())
            hcode, health, _ = self.cli("health")
        self.assertEqual((code, obj["outcome"], obj["finding"]["code"]), (0, "BUSY", "BENCH_BUSY"))
        self.assertEqual((hcode, health["status"]), (0, "BUSY"))
        self.assertEqual(self.runner.calls, [])
        self.assertFalse((self.state / "jobs" / "job-1").exists(), "BUSY must not claim the job id")

    # -- duplicates -----------------------------------------------------------

    def test_duplicate_same_request_reemits_without_running(self):
        _, first, _ = self.cli(*self.run_args())
        admits = []
        code, second, _ = self.cli(*self.run_args(), admit=lambda p: admits.append(p) or BUGGY_SHA)
        self.assertEqual((code, second), (0, first))
        self.assertEqual(self.runner.calls, ["job-1"])
        self.assertEqual(admits, [], "a stored result is re-emitted without re-running admission")

    def test_corrupt_job_state_exit_2(self):
        jd = self.state / "jobs" / "job-1"
        jd.mkdir(parents=True)
        (jd / "request.json").write_text("{not json", encoding="utf-8")
        code, obj, err = self.cli(*self.run_args())
        self.assertEqual((code, obj), (2, None))
        self.assertEqual(self.runner.calls, [])

    def test_windows_reserved_job_ids_rejected(self):
        for jid in ("con", "NUL", "com1.x", "Lpt9"):
            code, obj, _ = self.cli(*self.run_args(job=jid))
            self.assertEqual((code, obj), (2, None), jid)
        self.assertEqual(self.runner.calls, [])

    def test_duplicate_different_request_exit_2(self):
        self.cli(*self.run_args())
        code, obj, err = self.cli(*self.run_args(name="Other"))
        self.assertEqual((code, obj), (2, None))
        self.assertIn("job-1", err)
        self.assertEqual(self.runner.calls, ["job-1"])

    def test_crashed_job_reports_interrupted_without_flashing(self):
        jd = self.state / "jobs" / "job-1"
        jd.mkdir(parents=True)
        (jd / "request.json").write_text(json.dumps(bench.request_record("job-1", "ble.adv", BUGGY_SHA,
                                                                        "LabSensor")), encoding="utf-8")
        code, obj, _ = self.cli(*self.run_args())
        self.assertEqual(code, 0)
        self.assertEqual((obj["outcome"], obj["finding"]["code"]), ("INFRA_ERROR", "CAPTURE_INTERRUPTED"))
        self.assertEqual(self.runner.calls, [])
        self.assertEqual(self.recovered, [1], "golden is restored on A after an interrupted job")
        code2, again, _ = self.cli(*self.run_args())
        self.assertEqual(again, obj)
        self.assertEqual(self.recovered, [], "re-emitting does not touch the bench")

    # -- health ---------------------------------------------------------------

    def test_health_ready_and_unavailable(self):
        code, obj, _ = self.cli("health")
        self.assertEqual((code, obj["status"], obj["source"]), (0, "READY", "hardware"))
        code, obj, err = self.cli("health", probe=lambda: (False, "scanner silent"))
        self.assertEqual((code, obj["status"]), (0, "UNAVAILABLE"))
        self.assertIn("scanner silent", err)

    def test_health_probe_exception_is_unavailable(self):
        for exc in (hw.BenchError("SCANNER_UNAVAILABLE", "gone"), KeyError("ready")):
            def boom():
                raise exc
            code, obj, _ = self.cli("health", probe=boom)
            self.assertEqual((code, obj["status"]), (0, "UNAVAILABLE"), exc)


class StageImageTest(unittest.TestCase):
    def test_copy_matches_admitted_digest(self):
        with tempfile.TemporaryDirectory() as d:
            staged = job.stage_image(BUGGY, pathlib.Path(d), BUGGY_SHA)
            self.assertEqual(hw.sha256_file(staged), BUGGY_SHA)
            self.assertNotEqual(staged.resolve(), BUGGY.resolve())

    def test_changed_after_admission_refused(self):
        with tempfile.TemporaryDirectory() as d:
            with self.assertRaises(hw.BenchError) as ctx:
                job.stage_image(BUGGY, pathlib.Path(d), "0" * 64)
            self.assertEqual(ctx.exception.code, "FLASH_FAILED")


class UartTapTest(unittest.TestCase):
    def test_stop_before_start_closes_port(self):
        class FakeSerial:
            closed = False
            def close(self):
                self.closed = True
        tap = hw.UartTap.__new__(hw.UartTap)
        tap.s, tap.lines = FakeSerial(), []
        tap._stop = __import__("threading").Event()
        tap._t = __import__("threading").Thread(target=lambda: None)
        self.assertEqual(tap.stop(), [])
        self.assertTrue(tap.s.closed)


class AdmissionTest(unittest.TestCase):
    def test_approved_image_admitted(self):
        self.assertEqual(bench.admit(BUGGY), BUGGY_SHA)

    def test_not_an_image_rejected(self):
        with self.assertRaises(bench.Rejected):
            bench.admit(pathlib.Path(__file__))

    def test_valid_image_not_on_allowlist_rejected(self):
        with self.assertRaisesRegex(bench.Rejected, "not on the approved list"):
            bench.admit(BUGGY, approved={})

    def test_missing_file_rejected(self):
        with self.assertRaises(bench.Rejected):
            bench.admit(APPROVED / "nope.bin")

    def test_directory_rejected(self):
        with self.assertRaises(bench.Rejected):
            bench.admit(APPROVED)


if __name__ == "__main__":
    unittest.main()
