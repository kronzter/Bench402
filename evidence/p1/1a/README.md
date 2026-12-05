# 1A · Two attributable raw captures (hardware)

**Environment:** hardware. Two ESP32-S3 (QFN56) rev v0.2 boards on CP2102 UART bridges, Windows 11 bench host, ESP-IDF v5.5.2, esptool 4.11.dev2, pyserial 3.5. Captured 2026-12-05. Source: commit `d2e160a`; captured from that working tree (on `9b3ed9e`) before it was committed.

**Result:** the buggy image prints `advertising started` while B captures A's primary payload with no name: **FAIL / ADV_NAME_MISSING**. The fixed image, same boards, address, name and 5,000 ms window, gives **PASS / ADV_NAME_MATCH**. Both findings come from real primary packets, not an empty window.

| Record | Job | Flashed app SHA-256 | Primary packets from A | Payload (every packet) | Finding |
|---|---|---|---|---|---|
| [bench-fail.json](bench-fail.json) | `p1-1a-buggy-01` | `517025618dc1329f5cef76d0f81ad21e9f6be087c8cf39beeace1585bb06d58c` | 45 `ADV_IND`, first at +218 ms | `020106` (Flags only) | FAIL / ADV_NAME_MISSING |
| [bench-pass.json](bench-pass.json) | `p1-1a-fixed-01` | `e90211b4306dffa735141b8e69acf12051404450a5c9b6b2351e7fa82ad0e29a` | 44 `ADV_IND`, first at +324 ms | `020106 0a09 4c616253656e736f72` (Flags + complete name "LabSensor") | PASS / ADV_NAME_MATCH |

Both UART excerpts end `bench402 demo addr=94:A9:90:1C:80:52 name=LabSensor` / `advertising started`; the console cannot tell the images apart, the radio can. Each window also held one empty `SCAN_RSP` per advertisement (45 and 44); scan responses are kept in `meta.json` and never count toward the verdict.

## Bench identity

| Role | Bridge serial | BLE address | Confirmed by |
|---|---|---|---|
| A · DUT | `48A03DE15D6DEF1196E7CEA7C169B110` | `94:A9:90:1C:80:52` (public, factory MAC + 2) | A's UART under golden, demo-buggy and demo-fixed images, and B's over-the-air observation |
| B · instrument | `1E368FA51D6DEF11A650CDA7C169B110` | `94:A9:90:1C:82:22` | scanner `self_report` |

Ports are resolved by bridge serial at run time ([boards.md](boards.md), reverse-order reconnect verified). Packets are attributed to A by address only; the expected name plays no part in attribution.

## Images

| Image | Board | App SHA-256 |
|---|---|---|
| `firmware/golden` | A (control and restore) | `37fecb19826d08cc5b60457d5c397598425142d728bff7c2f6d7a664f93073a4` |
| `firmware/demo` buggy (default build) | A | `517025618dc1329f5cef76d0f81ad21e9f6be087c8cf39beeace1585bb06d58c` |
| `firmware/demo` fixed (`-DDEMO_FIXED=1`) | A | `e90211b4306dffa735141b8e69acf12051404450a5c9b6b2351e7fa82ad0e29a` |
| `firmware/scanner` | B | bin `9012b2c7730071875f3ae595653316c154ecb6882d65972025f595f9a829fd2b`, ELF `f705332b1c17cd0df221d9bfda6a9d20f42294c7636ae99fb1d98efe95613caa` |

The only source difference between buggy and fixed is the `#ifdef DEMO_FIXED` block in `firmware/demo/main/ble_adv.c` that sets `fields.name`. The golden beacon is `02 01 06 | 10 ff ffff "HIL402-GOLDEN"`; NimBLE sends it as `ADV_SCAN_IND`.

## Commands (bench host)

Build, from an ESP-IDF v5.5.2 PowerShell (from Git Bash first clear `MSYSTEM`, which ESP-IDF rejects, and use `-ExecutionPolicy Bypass`):

```powershell
Remove-Item Env:MSYSTEM; . $HOME\esp\v5.5.2\esp-idf\export.ps1
cd firmware\golden;  idf.py build
cd ..\scanner;       idf.py build
cd ..\demo;          idf.py -B build-buggy build; idf.py -B build-fixed -DDEMO_FIXED=1 build
```

Flash B once (from `firmware/scanner/build`): `python -m esptool --chip esp32s3 -p <B port> -b 460800 write_flash "@flash_args"`.

Capture and verify, with the ESP-IDF Python env (`~/.espressif/python_env/idf5.5_py3.11_env`) for capture and any Python with `jsonschema` for verification:

```sh
python firmware/runner/capture_1a.py --variant buggy --job p1-1a-buggy-01   # ~45 s
python firmware/runner/capture_1a.py --variant fixed --job p1-1a-fixed-01   # ~45 s
cp evidence/p1/1a/p1-1a-buggy-01/result.json evidence/p1/1a/bench-fail.json
cp evidence/p1/1a/p1-1a-fixed-01/result.json evidence/p1/1a/bench-pass.json
PYTHONPATH=firmware/runner python firmware/runner/verify_1a.py evidence/p1/1a/bench-fail.json evidence/p1/1a/bench-pass.json
python -m unittest discover -s firmware/runner          # decoder unit tests, 24 pass
```

Each capture: resolve ports by bridge serial → B `self_report` → flash + verify golden on A, check A's UART reports the configured address → 3 s control window on B must contain the golden payload → flash + verify the demo variant (3/3 regions "Hash of data verified") → open A's UART, reset A, one 5,000 ms window on B filtered to A's address → decode primary payloads → flash golden again and confirm B sees it.

## Verification output

```
schema bench-fail.json: valid
schema bench-pass.json: valid
re-decode bench-fail.json from evidence\p1\1a\p1-1a-buggy-01/scanner.log: FAIL/ADV_NAME_MISSING, 45 primary, 45 scan responses -> reproduces record
re-decode bench-pass.json from evidence\p1\1a\p1-1a-fixed-01/scanner.log: PASS/ADV_NAME_MATCH, 44 primary, 44 scan responses -> reproduces record
cross-checks: distinct job IDs and digests; same boards, DUT address, name, recipe and window; opposite outcomes
RESULT: OK
```

Schema validation is Draft 2020-12 (jsonschema 4.26). `rfc3339-validator` is not installed, so jsonschema skips `date-time`; `verify_1a.py` checks `startedAt` itself.

## Freshness check

[power-off-check.log](power-off-check.log): with A running golden, a 3 s window filtered to A had 54 packets. Holding A's EN low through RTS, a fresh 3 s window had **0** packets from A while B still received 42 reports from other devices. After release, 56. Old traffic does not carry into a new window, and each scanner line carries its window ID.

## Files per job

`result.json` (bench v1 record), `scanner.log` (every instrument line with host timestamp, commands prefixed `>`), `uart-a.log` (A's console from reset), `esptool.log` (golden, demo and restore flashes), `control.json` (pre and post golden windows), `meta.json` (ports, scanner self-report, window summary, scan responses, golden restore).

## Limits and notes

- Builds embed the compile time (`CONFIG_APP_COMPILE_TIME_DATE=y`), so rebuilding identical source gives a new digest. After the human check, B was reflashed from the committed scanner source (ELF `f6afa0397648ce661d16ce017ace7753bed04de9d1bb8705e212b0b6691eeb44`) following a reverted status-light experiment (D-P1-004); the 1A captures used ELF `f705332b…`.
- The instrument and operator are trusted; timestamps are host clock (`startedAt`) and instrument `esp_timer` (offsets).
- `startedAt` is taken on the host just before the scan command; the window opens on B a few milliseconds later.
- Boot logs warn that the image header says 2 MB flash on an 8 MB part, and that first-boot RF calibration ran in full. Neither affects the measurement.
- AI assistance (Claude Code) wrote the firmware, runner, verification and this record and ran the commands. A human verified the board mapping and capture pair as described below.

## Human verification (2026-12-05, P1)

1. **Board mapping.** With the board labelled "B" unplugged, only bridge serial `48A03DE15D6DEF1196E7CEA7C169B110` (COM8) remained: the labelled board A. Physical labels agree with the recorded roles. With B absent, the runner refused with `BOARD_ID_MISMATCH` instead of choosing a port.
2. **Capture pair, independent instrument.** A phone running nRF Connect scanned A at `94:A9:90:1C:80:52`:
   - buggy image: name N/A, legacy advertising, Flags "LE General Discoverable, BR/EDR not supported", raw data `0x020106` (one field, len 2, type 0x01, value 0x06), matching `bench-fail.json`;
   - fixed image: name "LabSensor", raw data matching `0x0201060A094C616253656E736F72` in `bench-pass.json`.
   A's UART was identical for both images (`name=LabSensor`, `advertising started`).

Golden was restored on A afterwards (UART `bench402 golden beacon advertising addr=94:A9:90:1C:80:52`).
