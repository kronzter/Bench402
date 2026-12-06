# M4 P1 evidence: joined paid FAIL → agent repair → paid PASS, with the run cap

P1 operated the bench and records the hardware half. P2 ran the buyer side through the public MCP service, and records ENS, quotes, reservations, settlements and the cap simulation. P2's half is in [evidence/p2/5/README.md](../../p2/5/README.md#live-joined-external-mcp-rehearsal-session-7-2026-12-06-live_hardware--live_testnet).

**Status: done on 2026-12-06 (UTC), on the bench and on Tachi Signet (`LIVE_HARDWARE` + `LIVE_TESTNET`). Bench half below.** The earlier hardware-only loop is in [local/](local/README.md).

## Setup

- **Bench host:** Windows, `main` at `56f2e07`. That revision includes P2's `258a8f5`, which passes Windows platform variables to the controlled build, and `56f2e07`, which fixes a lock race in `POST /runs`.
  - The lab server (`status.ts`) was restarted on `56f2e07` at about 11:27Z, between run 1 and run 2.
  - Before that restart, two `precheck_firmware` calls for the repair failed with `Support for platform 'Windows-' hasn't been added yet`. Nothing was charged and nothing reached the bench.
- **Services on the bench host ([D-P2-017](../../../DECISIONS_P2.md#d-p2-017--acknowledge-vercel-site-silicakronzterdev-and-place-always-on-judge-service--lab-worker-on-p1-host)):** the lab server (4020 → `bench402.kronzter.dev`), the lab worker, and the judge (4030 → `judge.kronzter.dev`), behind one cloudflared tunnel.
- **Buyer workspace:** the public challenge repo [`kronzter/bench402-challenge`](https://github.com/kronzter/bench402-challenge) at `d80ec33`, byte-identical to the lab base `8354774`, with no prepared repair ([D-P1-014](../../../DECISIONS_P1.md#d-p1-014--public-challenge-repo-kronzterbench402-challenge-and-a-separate-guide-checkout-commit)).
- **Session:** Signet `Session 7`, Runs 4 and 5. This replaces the run sheet's Session 4; see P2's evidence.
- **Count baselines:**
  - P1 took `bench.py count --since 2026-12-06T11:15:56Z` = **0** before run 1 claimed. The count since `2026-12-06T00:00:00Z` was also 0.
  - P2's window starts at `2026-12-06T11:14:55Z`. Counts with both start times are given below and agree.
- **Health during the paid runs:** `bench.py health` was **not** run, because it takes the bench lock and a paid dispatch at the same moment would get `BUSY`. Availability came from the lab's cached `/health`, which was READY.

## Summary

| | Run 1 | Run 2 |
|---|---|---|
| Job | `p2-mcp-985b1ff3-e63a-44cc-9b54-2e48a45aa615` | `p2-mcp-2003689d-ef4d-466f-b544-18a16917252d` |
| Image | `efe4178d08c1…f05a87a`: the unmodified example, built from an empty diff | `991b556135de…b9ba3db`: the agent's diff `80c76d40…adab9`, built by the lab ([patch](../../p2/5/session-7-agent-repair.patch)) |
| Capture window | `cap-1796555785`, from 11:16:25Z, 5000 ms, 86 reports from `94:A9:90:1C:80:52` | `cap-1796556599`, from 11:29:59Z, 5000 ms, 88 reports from `94:A9:90:1C:80:52` |
| Primary payload | `020106` | `0201060a094c616253656e736f72` (`LabSensor`) |
| Bench result | FAIL / ADV_NAME_MISSING | PASS / ADV_NAME_MATCH |
| Phases | CLAIMED, GOLDEN_OK, FLASHED, OBSERVED, RESTORED, DONE FAIL | CLAIMED, GOLDEN_OK, FLASHED, OBSERVED, RESTORED, DONE PASS |
| Settlement (P2) | FAIL `340afb56…d5891`, evidence hash `0x8ed0fc05…dc55f` | PASS `7e0f1648…3c844`, evidence hash `0x1cd6378c…8cf4c` |

- Run 2's image is distinct from run 1's and from P1's prepared repair (`f6667abc…`). The lab recorded it in `state/admitted.json` as "lab build of a controlled repair" against base `8354774`.
- The job files are in [jobs/](jobs/), without `image.bin`.

## Checks (bench host)

| Command | Observed |
|---|---|
| `verify.py --pair <run 1>/result.json <run 2>/result.json` | `RESULT: OK` ([verify-pair.txt](verify-pair.txt)): both records are schema-valid, both re-decode from raw `scanner.log` (43 and 44 primary packets) and reproduce the record, and the cross-checks pass (distinct job IDs and digests; same boards, DUT address, name, recipe and window; opposite outcomes) |
| `bench.py count --since 11:15:56Z`, after run 2 and before the cap simulation | `2`: the two jobs and digests above |
| `bench.py count --since 11:14:55Z` and `--since 11:15:56Z`, after the cap simulation and session close (11:34:26Z) | `2` for both, with identical jobs and digests ([count-after-close.json](count-after-close.json)). P2's third attempt (`RunCapExceeded` `0xcd270357`, simulation only, block `2105166`) never reached the bench |
| `bench.py health` after the close | `READY`: A on COM8, B on COM9, golden beacon seen ([health-after-close.json](health-after-close.json)) |

## Human verification

The bench owner confirmed on 2026-12-06:

1. Board B lit blue for each job's scan windows, in both runs.
2. Nobody touched the boards or cables during either paid run.
3. nRF Connect on a phone showed `LabSensor` for run 2.
