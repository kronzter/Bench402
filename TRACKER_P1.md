# bench402 · P1 physical bench

P1 updates this file and owns `firmware/`, including the private runner. Store new hardware evidence under `evidence/p1/`. Compare the same ID in the [P2 tracker](TRACKER_P2.md) before a handoff. The [milestone tracker](TRACKER.md) records project-wide completion.

| ID | P1 work and exit check | What P2 can consume or verify | State | Evidence |
|---|---|---|---|---|
| 0 | Use the locked health and run CLI. | P2 can start with the same flags and fixture JSON. | MOCKED | [Bench schema](schema/bench-v1.schema.json) and [fixtures](schema/fixtures/) |
| 1A | Pin both boards. Capture buggy and fixed images using the same DUT identity, expected name and bounded window. Decode the primary payload independently of UART. | Give P2 the raw packets, UART excerpts and image digests. Compare both observations with the schema and flag any field that cannot represent them. | LIVE_HARDWARE (human-verified 2026-12-05: board mapping by unplugging B; both payloads confirmed on a phone with nRF Connect) | [1A evidence](evidence/p1/1a/README.md): [FAIL](evidence/p1/1a/bench-fail.json) and [PASS](evidence/p1/1a/bench-pass.json), raw logs, digests; [P2 handover](docs/handover/2026-12-05-p1-to-p2-after-1a.md) |
| 1B | P2 leads the network work. Continue 1A and 2 while networks provision. | See P2’s 1B evidence. | — | P1 operator provided the public endpoint, a Cloudflare tunnel on the bench host ([endpoint](evidence/p2/1b/sepolia/endpoint.md), [D-P2-009](DECISIONS_P2.md#d-p2-009--p1-operator-provisions-the-1b-public-endpoint-via-a-cloudflare-named-tunnel)). P1 reproduced P2's [1B proof](evidence/p2/1b/README.md) read-only from the bench host at `0a62e0b` on 2026-12-05T19:32Z: `ens:resolve bench402.eth` and `signet:verify` of the 60,000 mint both exit 0 |
| 2 | Run both images through the real CLI, implemented in Python under `firmware/runner/` ([D-P1-001](DECISIONS_P1.md#d-p1-001--bench-runner-in-python-not-go)). Exercise busy, duplicate job and scanner disconnect. Verify golden restore and that retries cannot flash twice. | Supply the invocation, expected runtime and schema-valid stdout from real runs. P2 can replay these outputs through its parser. | LIVE_HARDWARE (human-verified 2026-12-05: B unplugged by hand before and during runs) | [M2 evidence](evidence/p1/2/README.md): `bench.py health|run`, FAIL/PASS pair, BUSY, duplicate job, B-disconnect drill, ~45 s per job; [D-P1-006](DECISIONS_P1.md#d-p1-006--runner-exits-0-for-every-printed-record-including-infra_error-and-busy), [D-P1-007](DECISIONS_P1.md#d-p1-007--admission-rejection-is-exit-2-with-no-record), [D-P1-008](DECISIONS_P1.md#d-p1-008--filelock-added-to-the-bench-host-python-environment); [P2 handover](docs/handover/2026-12-05-p1-to-p2-after-m2.md) |
| 3 | Supply the approved buggy image and run the joined FAIL. In a separate session, induce an instrument failure after reservation. | Give P2 the job ID, flashed digest and capture for the paid run, plus the infrastructure result for the refund drill. | LIVE_HARDWARE + LIVE_TESTNET (human-verified 2026-12-05: the bench owner pulled B for both refund drills and watched the paid FAIL hands-off) | [M3 evidence](evidence/p1/3/README.md), joined with [P2's M3 evidence](evidence/p2/3/README.md) on Signet:
  - `p2-m3-live-refund-01`: INFRA_ERROR / RESTORE_FAILED (B pulled after the capture), RunRefunded and closeSession.
  - `p2-m3-live-refund-03`: INFRA_ERROR / CAPTURE_INTERRUPTED (B pulled during the capture), RunRefunded and closeSession.
  - `p2-m3-live-fail-01`: FAIL / ADV_NAME_MISSING, `buggy.bin` `517025618dc1…` flashed once across a duplicate paid request, RunSettled(FAIL).
  - `health` READY after each job. All P1 records validate against the bench v1 schema (now including `build` and `count`) |
| 4 | Build the controlled repair and capture a fresh PASS. Check the bench execution count across the two paid jobs and the third attempt. | Give P2 both digests and the new packet. Confirm the count stays at two after the guard refusal. | LIVE_HARDWARE + LIVE_TESTNET (human-verified 2026-12-06: the bench owner saw B blue for each job, left the boards untouched, and saw `LabSensor` in nRF Connect for run 2) | [M4 joined evidence](evidence/p1/4/README.md), joined with [P2's Session 7 evidence](evidence/p2/5/README.md#live-joined-external-mcp-rehearsal-session-7-2026-12-06-live_hardware--live_testnet) on Signet Session 7:
  - **Run 1** `p2-mcp-985b1ff3-…`: FAIL / ADV_NAME_MISSING on `efe4178d…`, the unmodified example, with payload `020106`. Settled FAIL (`340afb56…`).
  - **Run 2** `p2-mcp-2003689d-…`: PASS / ADV_NAME_MATCH on `991b5561…`, the lab's build of the agent's own diff from the public challenge repo. Payload `0201060a094c616253656e736f72`. Settled PASS (`7e0f1648…`).
  - `verify.py --pair` RESULT OK.
  - `count` = 2 before and after P2's simulated third attempt (`RunCapExceeded`), with both window starts (`11:14:55Z`, `11:15:56Z`).
  - `health` READY after the close.

  Earlier local loop, [M4 local evidence](evidence/p1/4/local/README.md), hardware only, no chain (human-verified 2026-12-05: the bench owner saw `LabSensor` in nRF Connect and B blue, job `p1-m4-repair-03`):
  - The example (`firmware/example`, now `8354774` with the Board A LED, [D-P1-012](DECISIONS_P1.md#d-p1-012--board-a-rgb-led-in-golden-and-the-m4-example)) builds reproducibly: five builds give `efe4178d…` (before the LED, `134b2750…`) ([repro](evidence/p1/4/local/repro.md)).
  - `bench.py build` admits it, and the bench gives FAIL / ADV_NAME_MISSING.
  - A prepared four-line repair diff is ADMITTED (now `f6667abc…`; before the LED `33dadf3f…`; about 20 s), and the bench gives PASS / ADV_NAME_MATCH with `LabSensor` in the primary payload.
  - A diff that touches `CMakeLists.txt` is REJECTED with nothing built.
  - `count` = 2.
  - [D-P1-010](DECISIONS_P1.md#d-p1-010--benchpy-build-the-lab-builds-the-buyers-repair-from-a-diff) and [D-P1-011](DECISIONS_P1.md#d-p1-011--runtime-admitted-list-beside-the-committed-approvedjson) are PROPOSED. |
| 5 | Restore golden firmware, verify bench health and keep the boards available for the external rehearsal. | Match physical evidence to the run IDs P2 shows in the public console and recording. | TODO (public hosting live on the bench host; no rehearsal run yet) | Hosting checked 2026-12-06 ([D-P1-013](DECISIONS_P1.md#d-p1-013--p1-hosts-the-public-site-on-vercel-at-silicakronzterdev), [D-P2-017](DECISIONS_P2.md#d-p2-017--acknowledge-vercel-site-silicakronzterdev-and-place-always-on-judge-service--lab-worker-on-p1-host), [D-P1-014](DECISIONS_P1.md#d-p1-014--public-challenge-repo-kronzterbench402-challenge-and-a-separate-guide-checkout-commit)):
  - **Site:** `https://silica.kronzter.dev` on Vercel. Its Live page shows "Bench online" in a browser, with no console errors.
  - **Bench host processes:** lab server `status.ts` (4020 → `bench402.kronzter.dev`), `lab-worker-cli.ts watch`, and judge `judge-cli.ts` (4030 → `judge.kronzter.dev`), all behind one cloudflared tunnel.
  - **From outside:** `health` READY with both boards on COM8/COM9. `POST /builds` without a token returns 401. MCP `initialize` and `tools/list` return 8 tools. CORS allows only the site.
  - **Signers:** both testnet signer files load and match their expected addresses.
  - **Challenge repo:** `kronzter/bench402-challenge` at `d80ec33`, byte-identical to the lab base `8354774`, with no prepared repair. `/agent-guide.txt` clones it.
  - **Done since:**
    - The M4 joined paid pair ran on Session 7 (row 4).
    - The board photo is in the README.
    - Foundry and Anvil checks pass on the bench host ([M5 P1 evidence](evidence/p1/5/README.md)): `forge fmt` (LF export), `forge lint`, 26/26 `forge test --fuzz-runs 512`, and `test:anvil` with all three scripts.
  - **Pending:** the external rehearsal, the refund and lease-timeout drills, the sponsored-session top-up, and the video. |

## Updating a handoff

Update only the P1 state and evidence here. Use the states in the project tracker. A dash in State means the other builder owns that milestone. Record the command, revision, environment and observed result. Once a real job exists, include its job ID and image digest so P2 can match the record.

P1 maintains the bench schema, measurement fixtures and mock. P2 maintains the quote fixture. If the CLI or measurement shape needs to change, agree on the example with P2 first and verify it with both the runner and the consumer. Keep hardware scripts with the runner in `firmware/`.

Record every deviation from the plans or trackers in [DECISIONS_P1.md](DECISIONS_P1.md) before or in the same commit as the change, and link the entry from the affected row. Mark entries that affect P2 `PROPOSED` until P2 acknowledges them.
