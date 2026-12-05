# Milestone 2 · One physical job from a command (hardware)

**Environment:** hardware. Same bench as [1A](../1a/README.md): two ESP32-S3 boards on CP2102 bridges, Windows 11 bench host, ESP-IDF v5.5.2 Python environment (Python 3.11, esptool 4.11.dev2, pyserial 3.5, filelock). Captured 2026-12-05. The runner source is in the same commit as this README.

**Result:** `firmware/runner/bench.py` implements the Gate 0 CLI on the real bench. Both approved images give the expected finding from one command each. Busy, duplicate-job and B-disconnect cases give the documented records. Golden firmware is back on A after every run, including the run where B was pulled mid-capture. No retry flashed twice. All 20 records validate against `schema/bench-v1.schema.json`, and every capture rebuilt from its raw scanner log reproduces its record.

## Commands

From the repo root, with the ESP-IDF Python (`PY=C:/Users/harsh/.espressif/python_env/idf5.5_py3.11_env/Scripts/python.exe`):

```sh
$PY firmware/runner/bench.py health
$PY firmware/runner/bench.py run --job <id> --recipe ble.adv --image firmware/approved/buggy.bin --expected-name LabSensor
$PY firmware/runner/bench.py run --job <id> --recipe ble.adv --image firmware/approved/fixed.bin --expected-name LabSensor
```

Stdout is one JSON line; stderr carries diagnostics. Exit 0 whenever a record is printed, 2 for bad arguments or a rejected image (no stdout), 1 for a runner bug ([D-P1-006](../../../DECISIONS_P1.md#d-p1-006--runner-exits-0-for-every-printed-record-including-infra_error-and-busy), [D-P1-007](../../../DECISIONS_P1.md#d-p1-007--admission-rejection-is-exit-2-with-no-record)).

## Runs, in order

`cli/` holds the exact stdout (`.out`) and stderr (`.err`) of each command. `jobs/<jobId>/` is the runner's job state: `request.json`, `phases.log`, `result.json`, and raw `scanner.log`, `uart-a.log`, `esptool.log`, `control.json`, `meta.json`.

| # | Command | Observed | Exit |
|---|---|---|---|
| 01 | `health` | READY | 0 |
| 02 | `run p1-m2-buggy-01` buggy.bin | FAIL / ADV_NAME_MISSING, 44 primary packets, 44.6 s | 0 |
| 03 | `run p1-m2-fixed-01` fixed.bin | PASS / ADV_NAME_MATCH, 45 primary packets, 44.8 s | 0 |
| 04 | repeat `run p1-m2-buggy-01`, same request | byte-identical to 02 in 0.4 s; `esptool.log` unchanged (no flash) | 0 |
| 05 | `run p1-m2-buggy-01` with fixed.bin | refused: job exists with a different request; no stdout | 2 |
| 06–08 | `run p1-m2-busy-holder-01`, then during it `run p1-m2-busy-second-01` and `health` | second run BUSY / BENCH_BUSY and its job ID not claimed; health BUSY; holder finished PASS | 0 |
| 09–11 | B unplugged (port list shows only A): `health`, `run p1-m2-b-out-01` | UNAVAILABLE; INFRA_ERROR / SCANNER_UNAVAILABLE, nothing flashed | 0 |
| 12 | B replugged: `health` | READY | 0 |
| 13 | `run p1-m2-b-pulled-01`, B pulled 11.6 s in (during the pre-run control window) | INFRA_ERROR / CONTROL_BEACON_MISSING; A stayed on golden. The code was wrong: a lost scanner should report SCANNER_UNAVAILABLE. Fixed in `job.py` before the remaining runs; the record is kept as captured. | 0 |
| 14 | `run p1-m2-b-pulled-02`, B pulled about 27 s in (inside the capture window) | INFRA_ERROR / CAPTURE_INTERRUPTED with A's console excerpt. Phases CLAIMED → GOLDEN_OK → FLASHED → DONE; golden then re-flashed and verified on A without B (`meta.json`: `bestEffortRestore`) | 0 |
| 15 | B replugged: `health` | READY, with no manual recovery | 0 |
| 16 | `run p1-m2-buggy-02`, `run p1-m2-fixed-02` (final code) | FAIL / ADV_NAME_MISSING, 45 packets, 44.5 s; PASS / ADV_NAME_MATCH, 44 packets, 44.7 s; phases CLAIMED → GOLDEN_OK → FLASHED → OBSERVED → RESTORED → DONE | 0 |
| 17 | `health` | READY | 0 |
| 18 | `health` (after the review fixes below) | READY | 0 |
| 19 | `run p1-m2-buggy-03`, `run p1-m2-fixed-03` (final committed code) | FAIL / ADV_NAME_MISSING, 43 packets, 44.7 s; PASS / ADV_NAME_MATCH, 45 packets, 44.5 s; esptool flashed the job's staged copy `jobs/<id>/image.bin` (not kept in evidence; digest in `request.json`) | 0 |
| 20 | `run p1-m2-crashed-01` after leaving a claimed job with no result, as a killed runner would | INFRA_ERROR / CAPTURE_INTERRUPTED, job image not flashed; stderr: `golden flashed and verified on A` | 0 |
| 21 | `health` | READY | 0 |

Runs 02, 03 and 06 used the runner before the job phase markers were wired up, so their `phases.log` holds only CLAIMED and DONE. Their records and logs are otherwise complete.

**Reference pair for P2:** `jobs/p1-m2-buggy-03/result.json` and `jobs/p1-m2-fixed-03/result.json`.

### Review fixes before commit

A code review after runs 01–17 found failure paths that could print a traceback instead of a record, or flash an image other than the admitted one. Fixed before runs 18–21:
- Any unexpected error in a job (including malformed instrument output) becomes INFRA_ERROR, never a traceback. Health reports UNAVAILABLE instead of crashing.
- The image is copied into the job directory, its SHA-256 must equal the admitted digest, and only that copy is flashed.
- A's port is released even if a capture fails before it starts.
- `result.json` is written before the best-effort logs.
- A finished job is re-emitted before admission runs.
- Replaying an interrupted job restores golden on A.
- Reserved Windows names (`CON`, `NUL`, `COM1`, ...) are refused as job IDs.

One finding is not fixed and is logged as [D-P1-009](../../../DECISIONS_P1.md#d-p1-009--empty-advertising-payload-cannot-be-recorded-in-bench-v1): bench v1 cannot represent a zero-length advertising payload.

## Timing (from `meta.json`)

| Step | Seconds |
|---|---|
| Golden flash + boot + 3 s control window | 14.8 |
| Job image flash with verify (3 regions) | 9.9 |
| Whole job, including capture and golden restore | 44.5–44.8 (7 runs) |
| Duplicate job re-emit | 0.4 |
| `health` (includes a 1 s golden window) | about 1.5 |

## Verification

```sh
PYTHONPATH=firmware/runner python firmware/runner/verify.py evidence/p1/2/jobs/*/result.json evidence/p1/2/cli/*health*.out evidence/p1/2/cli/07-busy-run.out
# 20 records: schema valid; 7 captures re-decoded from scanner.log reproduce their records -> RESULT: OK
PYTHONPATH=firmware/runner python firmware/runner/verify.py --pair evidence/p1/2/jobs/p1-m2-buggy-03/result.json evidence/p1/2/jobs/p1-m2-fixed-03/result.json
# distinct job IDs and digests; same boards, address, name, recipe and window; opposite outcomes -> RESULT: OK
$PY -m unittest discover -s firmware/runner
# 45 tests OK (no boards needed); bench-built records are checked against the schema
```

**Human verification (2026-12-05):** the bench owner unplugged Board B by hand for runs 09–11 and 14, and replugged it for 12 and 15. Run 14 was started from the owner's own terminal and B was pulled at about 27 s. The port list in `cli/09-ports-b-out.txt` shows only A's bridge while B was out.
