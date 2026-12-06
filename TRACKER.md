# bench402 milestone tracker

**Gate 0 — LOCKED.** Both builders use the v1 CLI and fixtures below. Coordinate changes to this interface before adoption.

| ID | Owner | Deliverable | Contract | State | Evidence | Blocking Next |
|---|---|---|---|---|---|---|
| 0 | P1 + P2 | Locked handoff, sample quote and mock bench | [Bench v1](schema/bench-v1.schema.json) | MOCKED | [Synthetic measurements and quote](schema/fixtures/), [executable mock](scripts/mock-bench.sh) | P1 and P2 can start independently |
| 1A | P1 | Two attributable raw captures on the same boards | Same expected name and bounded primary advertising window | LIVE_HARDWARE | [P1 proof](evidence/p1/1a/README.md), source `d2e160a`, phone-scanner human check; [P2 local replay](evidence/p2/1b/local/p1-replay.txt) | 2 |
| 1B | P2 | Signet write and independent ENSv2 resolution | Live registered name, reachable endpoint and committed write | LIVE_TESTNET | [1B proof](evidence/p2/1b/README.md): [Sepolia `bench402.eth`](evidence/p2/1b/sepolia/README.md) (`0x2ec80f77...`, `https://bench402.kronzter.dev/health`), [Signet `TestUSD`](evidence/p2/1b/signet/README.md) (`0x1a5bb9e9...`, 60,000 mint `68386639...`), human-verified by Person 2 (2026-12-05) | 3 |
| 2 | P1 + P2 | Single-job hardware runner (Python, [D-P1-001](DECISIONS_P1.md#d-p1-001--bench-runner-in-python-not-go)) with verified flash and golden restore, plus P2 CLI dispatch and replay | Bench v1 health and run, including disconnect | P1: LIVE_HARDWARE; P2: LOCAL_PASS | P1 hardware proof (human-verified 2026-12-05): [P1 M2](evidence/p1/2/README.md); P2 local CLI, concurrency/recovery & replay (`f9c54a9`, human-verified by Person 2 2026-12-05): [P2 M2](evidence/p2/2/README.md), [D-P2-007](DECISIONS_P2.md#d-p2-007--private-m2-bench-cli-durable-retryreconciliation-and-p1-exitadmission-contract); SessionGuard compacted locally (`823,088` gas): [deployment-gas.json](contracts/evidence/deployment-gas.json), [D-P2-008](DECISIONS_P2.md#d-p2-008--compact-sessionguard-below-signets-1000000-gas-cap) | 3 (P2 ready; awaiting joined M3 bench & Signet SessionGuard deploy) |
| 3 | P2 + P1 | First paid FAIL and infrastructure refund | Quote → reserve → verify → measure → settle or refund | P2: LIVE_TESTNET + LIVE_HARDWARE (rev `604df44` / `5530412`); P1: awaiting host evidence commit & D-P2-010 ack | [P2 M3 evidence](evidence/p2/3/README.md) · [M3 handover](docs/handover/2026-12-06-p2-to-p1-after-m3.md) · [P1 evidence](evidence/p1/3/README.md) | 4 (Session 3 open with `40000` available, `expiresAt: 1796512105`) |
| 4 | P2 + P1 | Buyer agent repairs and repeats the test | Paid FAIL and PASS, third reservation refused | P1: LIVE_HARDWARE + LIVE_TESTNET (joined Session 7, human-verified 2026-12-06); P2: LIVE_TESTNET (Session 7) + LOCAL_PASS | [P1 joined M4](evidence/p1/4/README.md): paid FAIL `efe4178d…` → agent repair PASS `991b5561…` (Session 7), `verify.py --pair` OK, `count` 2 before and after the cap simulation, `health` READY. [P2 Session 7](evidence/p2/5/README.md#live-joined-external-mcp-rehearsal-session-7-2026-12-06-live_hardware--live_testnet). Earlier: [P1 local loop](evidence/p1/4/local/README.md) (hardware only, no chain; human-verified 2026-12-05): example FAIL `efe4178d…`, prepared repair PASS `f6667abc…`, CMake diff rejected, `count` 2. [P2 M4 evidence](evidence/p2/4/README.md) (`456c227`): Session 4 funded ([D-P2-013](DECISIONS_P2.md#d-p2-013--m4-session-closeout-single-60000-mint-and-fresh-bounded-session-4)), schema/`/builds`/MCP/cap-sim `LOCAL_PASS` ([D-P2-014](DECISIONS_P2.md#d-p2-014--additive-buildcount-schema-d-p1-009-scope-authenticated-builds-simulation-only-cap-quote-and-stdio-mcp)), [M4 run sheet](docs/handover/2026-12-06-p2-to-p1-m4-run-sheet.md). Awaiting joined live rehearsal | 5 |
| 5 | P2 + P1 | Public console and external rehearsal | Fresh bounded session, inspectable receipts and recording | `LOCAL_PASS` (P2 static site + judge service + Streamable HTTP MCP local checks pass; live rehearsal pending) | [P2 M5 evidence](evidence/p2/5/README.md), [own-agent redesign](evidence/p2/5/redesign.md) (`D-P2-016`), [M5 handover](docs/handover/2026-12-06-p2-to-p1-after-m5.md); awaiting external-browser, live Signet, hardware, and Foundry rehearsal | Submission |

Record any deviation from the plan in [DECISIONS_P1.md](DECISIONS_P1.md) or [DECISIONS_P2.md](DECISIONS_P2.md) before or with the change, and link it from the affected row.

States are `TODO`, `MOCKED`, `LOCAL_PASS`, `LIVE_HARDWARE`, `LIVE_TESTNET` and `BLOCKED`. Record the environment for each piece of evidence when a milestone spans both hardware and testnet.

## Reproduce the Gate 0 handoff

From the repo root with a POSIX shell and Python 3 on PATH, run

```sh
scripts/mock-bench.sh health
scripts/mock-bench.sh run --job job-buggy --recipe ble.adv --image buggy.bin --expected-name LabSensor
scripts/mock-bench.sh run --job job-fixed --recipe ble.adv --image fixed.bin --expected-name LabSensor
```

Health reports READY. The buggy image returns FAIL with ADV_NAME_MISSING. The fixed image returns PASS with ADV_NAME_MATCH for LabSensor. Another expected name gives ADV_NAME_MISMATCH on the fixed image. The mock selects fixtures by basename, echoes the caller’s job ID and writes one JSON object to stdout. A valid FAIL exits zero. Invalid arguments exit 2. Fixture addresses, hashes, clocks, UART and radio captures are synthetic.

Human verification of Gate 0 is pending.
