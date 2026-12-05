# bench402 · P1 physical bench

P1 updates this file and owns `firmware/`, including the private runner. Store new hardware evidence under `evidence/p1/`. Compare the same ID in the [P2 tracker](TRACKER_P2.md) before a handoff. The [milestone tracker](TRACKER.md) records project-wide completion.

| ID | P1 work and exit check | What P2 can consume or verify | State | Evidence |
|---|---|---|---|---|
| 0 | Use the locked health and run CLI. | P2 can start with the same flags and fixture JSON. | MOCKED | [Bench schema](schema/bench-v1.schema.json) and [fixtures](schema/fixtures/) |
| 1A | Pin both boards. Capture buggy and fixed images using the same DUT identity, expected name and bounded window. Decode the primary payload independently of UART. | Give P2 the raw packets, UART excerpts and image digests. Compare both observations with the schema and flag any field that cannot represent them. | LIVE_HARDWARE (human-verified 2026-12-05: board mapping by unplugging B; both payloads confirmed on a phone with nRF Connect) | [1A evidence](evidence/p1/1a/README.md): [FAIL](evidence/p1/1a/bench-fail.json) and [PASS](evidence/p1/1a/bench-pass.json), raw logs, digests; [P2 handover](docs/handover/2026-12-05-p1-to-p2-after-1a.md) |
| 1B | P2 leads the network work. Continue 1A and 2 while networks provision. | See P2’s 1B evidence. | — | P1 operator provided the public endpoint, a Cloudflare tunnel on the bench host ([endpoint](evidence/p2/1b/sepolia/endpoint.md), [D-P2-009](DECISIONS_P2.md#d-p2-009--p1-operator-provisions-the-1b-public-endpoint-via-a-cloudflare-named-tunnel)). P1 reproduced P2's [1B proof](evidence/p2/1b/README.md) read-only from the bench host at `0a62e0b` on 2026-12-05T19:32Z: `ens:resolve bench402.eth` and `signet:verify` of the 60,000 mint both exit 0 |
| 2 | Run both images through the real CLI, implemented in Python under `firmware/runner/` ([D-P1-001](DECISIONS_P1.md#d-p1-001--bench-runner-in-python-not-go)). Exercise busy, duplicate job and scanner disconnect. Verify golden restore and that retries cannot flash twice. | Supply the invocation, expected runtime and schema-valid stdout from real runs. P2 can replay these outputs through its parser. | LIVE_HARDWARE (human-verified 2026-12-05: B unplugged by hand before and during runs) | [M2 evidence](evidence/p1/2/README.md): `bench.py health|run`, FAIL/PASS pair, BUSY, duplicate job, B-disconnect drill, ~45 s per job; [D-P1-006](DECISIONS_P1.md#d-p1-006--runner-exits-0-for-every-printed-record-including-infra_error-and-busy), [D-P1-007](DECISIONS_P1.md#d-p1-007--admission-rejection-is-exit-2-with-no-record), [D-P1-008](DECISIONS_P1.md#d-p1-008--filelock-added-to-the-bench-host-python-environment); [P2 handover](docs/handover/2026-12-05-p1-to-p2-after-m2.md) |
| 3 | Supply the approved buggy image and run the joined FAIL. In a separate session, induce an instrument failure after reservation. | Give P2 the job ID, flashed digest and capture for the paid run, plus the infrastructure result for the refund drill. | TODO | — |
| 4 | Build the controlled repair and capture a fresh PASS. Check the bench execution count across the two paid jobs and the third attempt. | Give P2 both digests and the new packet. Confirm the count stays at two after the guard refusal. | LIVE_HARDWARE for the local repair loop only (human-verified 2026-12-05: the bench owner saw `LabSensor` in nRF Connect and B blue, job `p1-m4-repair-03`). Paid runs and the guard refusal are pending | [M4 local evidence](evidence/p1/4/local/README.md), hardware only, no chain:
  - The example (`firmware/example` at `2a7240d`) builds reproducibly: five builds give `134b2750…` ([repro](evidence/p1/4/local/repro.md)).
  - `bench.py build` admits it, and the bench gives FAIL / ADV_NAME_MISSING.
  - A prepared four-line repair diff is ADMITTED (`33dadf3f…`, 19 s), and the bench gives PASS / ADV_NAME_MATCH with `LabSensor` in the primary payload.
  - A diff that touches `CMakeLists.txt` is REJECTED with nothing built.
  - `count` = 2.
  - [D-P1-010](DECISIONS_P1.md#d-p1-010--benchpy-build-the-lab-builds-the-buyers-repair-from-a-diff) and [D-P1-011](DECISIONS_P1.md#d-p1-011--runtime-admitted-list-beside-the-committed-approvedjson) are PROPOSED. |
| 5 | Restore golden firmware, verify bench health and keep the boards available for the external rehearsal. | Match physical evidence to the run IDs P2 shows in the public console and recording. | TODO | — |

## Updating a handoff

Update only the P1 state and evidence here. Use the states in the project tracker. A dash in State means the other builder owns that milestone. Record the command, revision, environment and observed result. Once a real job exists, include its job ID and image digest so P2 can match the record.

P1 maintains the bench schema, measurement fixtures and mock. P2 maintains the quote fixture. If the CLI or measurement shape needs to change, agree on the example with P2 first and verify it with both the runner and the consumer. Keep hardware scripts with the runner in `firmware/`.

Record every deviation from the plans or trackers in [DECISIONS_P1.md](DECISIONS_P1.md) before or in the same commit as the change, and link the entry from the affected row. Mark entries that affect P2 `PROPOSED` until P2 acknowledges them.
