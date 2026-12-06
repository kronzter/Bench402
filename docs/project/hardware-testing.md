# Testing the repair on two ESP32s

The cloud agent needs to know what the firmware does on silicon. Bench402 brings together the program’s serial output and an independent radio capture, then repeats the measurement after an edit.

[Overview](../../README.md) · [Whitepaper](../../whitepaper.md) · [Purchase protocol](protocol.md)

## The bench

![Two ESP32-S3 boards on the remote bench host](../images/boards.jpg)

| Component | Role |
| --- | --- |
| Board A | ESP32-S3 device under test, flashed with an admitted build |
| Board B | ESP32-S3 scanner, capturing A’s advertisements independently |
| Golden firmware | Known beacon used to check the bench and restore its state |
| Host | ESP-IDF v5.5.2 environment, Python runner and direct serial control |

The recorded host used A on COM8 and B on COM9. Stable USB-to-UART identities determine the board mapping. Serial port numbers may change after reconnecting. A’s recorded radio address was `94:A9:90:1C:80:52`. The scanner filters by the target address so a missing local name remains visible. [Board identities](../../evidence/p1/1a/boards.md)

## The recipe

`ble.adv` asks whether A’s primary advertisement contains the complete expected local name `LabSensor` during a 5000 ms capture. The runner checks the golden beacon, flashes the chosen image, observes A’s UART and B’s packets, restores golden firmware and persists the result.

```mermaid
flowchart LR
    Control["Check golden beacon"] --> Flash["Flash admitted image on A"]
    Flash --> Observe["Capture UART and radio for 5000 ms"]
    Observe --> Decode["Decode primary advertisements"]
    Decode --> Restore["Restore golden firmware"]
    Restore --> Record["Persist result and raw logs"]
```

Primary advertisements and scan responses are kept distinct. A capture must contain enough observations to support a finding. An empty or interrupted capture follows the runner’s error handling. The shared schema validates the result consumed by the buyer and settlement worker. [Classifier](../../firmware/runner/adv.py) · [Runner](../../firmware/runner/bench.py) · [Schema](../../schema/bench-v1.schema.json)

## Why the baseline fails

A’s UART reports `name=LabSensor` and `advertising started`. The code sets the GAP device name, then creates advertising fields containing only flags. The scanner captures the resulting primary payload.

| Bytes | Meaning |
| --- | --- |
| `02` | Field length, including the type byte |
| `01` | Flags field type |
| `06` | Flags value |

The three-byte packet proves that A is broadcasting. Its primary advertisement omits the local-name field, producing `ADV_NAME_MISSING`. The runner classifies this as a valid FAIL measurement.

## What the agent changed

The recorded agent patch reads the existing GAP name and adds its bytes, length and complete-name indicator to the advertising fields before calling `ble_gap_adv_set_fields`. The lab compiles this bounded source change against its pinned base and admits the new image digest. [Exact agent patch](../../evidence/p2/5/session-7-agent-repair.patch)

The public challenge repo contains the buggy example. Its checkout commit differs from the lab base but its example sources match. Build admission accepts a root-relative LF diff for `firmware/example/main/ble_adv.c`, limited to 40 changed lines and 64 KiB. Operators control the build environment. [Build policy and residual risks](../../DECISIONS_P1.md#d-p1-010--benchpy-build-the-lab-builds-the-buyers-repair-from-a-diff)

## The repaired capture

```text
Baseline   02 01 06
Repaired   02 01 06  0a 09  4c 61 62 53 65 6e 73 6f 72
                           L  a  b  S  e  n  s  o  r
```

The new field begins with length `0a`, followed by type `09` for complete local name. The following nine bytes decode to `LabSensor`. Classification produces `PASS / ADV_NAME_MATCH`.

| Invariant | Recorded pair |
| --- | --- |
| Bench and boards | Same stable board identities |
| Target address | `94:A9:90:1C:80:52` |
| Recipe / expected name / window | `ble.adv` / `LabSensor` / 5000 ms |
| Primary packet count | 43 baseline, 44 repaired |
| Image SHA-256 | Different baseline and repaired images |
| Payment | Each valid measurement settled 0.02 TestUSD |

Full digests and jobs are retained in the [hardware pair](../../evidence/p1/4/README.md) and the [baseline](../../evidence/p2/5/session-7-paid-fail.json) and [repair](../../evidence/p2/5/session-7-paid-pass.json) payment records.

## Inspect and reproduce the verdict

From the repository root, install the Python runner requirements in an appropriate virtual environment and run the saved pair through the verifier.

```bash
python3 -m pip install -r firmware/runner/requirements.txt
python3 firmware/runner/verify.py --pair \
  evidence/p1/4/jobs/p2-mcp-985b1ff3-e63a-44cc-9b54-2e48a45aa615/result.json \
  evidence/p1/4/jobs/p2-mcp-2003689d-ef4d-466f-b544-18a16917252d/result.json
```

The verifier checks schema validity, re-decodes the archived scanner logs and compares the pair’s identities and parameters. The recorded verification ended in `RESULT: OK`. Replaying the saved files reproduces a historical classification. A fresh physical run needs the configured bench. [Recorded verifier output](../../evidence/p1/4/verify-pair.txt)

## Operator observations

The bench owner confirmed that B lit blue for the scan windows, the boards and cables stayed untouched during both paid runs, and a phone running nRF Connect showed `LabSensor` after the repair. A’s challenge firmware displays yellow while advertising. Those lights help follow execution, while the captured bytes determine the result. [Human verification](../../evidence/p1/4/README.md) · [Scanner LED evidence](../../evidence/p1/led/README.md)

## Extending the service

The current recipe verifies one Bluetooth advertising behavior. Additional recipes could let agents test other device behavior and instruments. Each extension needs its own observation method, stable equipment identity, authorization policy and demonstrated failure recovery. Those capabilities remain future work in the [backlog](../../EXTENSIONS_V2.md).
