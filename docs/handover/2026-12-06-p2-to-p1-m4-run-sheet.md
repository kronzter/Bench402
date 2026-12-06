# P2 → P1 Milestone 4 Operator Run Sheet (Joined Live Rehearsal)

**Date:** 2026-12-06  
**Branch / Target:** `feat/p2-milestone-4` (to be merged to `main` upon P1/P2 signoff)  
**Decisions referenced:** [D-P2-013](../../DECISIONS_P2.md#d-p2-013--m4-session-closeout-single-60000-mint-and-fresh-bounded-session-4), [D-P2-014](../../DECISIONS_P2.md#d-p2-014--additive-buildcount-schema-d-p1-009-scope-authenticated-builds-simulation-only-cap-quote-and-stdio-mcp), [D-P1-009](../../DECISIONS_P1.md#d-p1-009--empty-advertising-payload-cannot-be-recorded-in-bench-v1), [D-P1-010](../../DECISIONS_P1.md#d-p1-010--benchpy-build-the-lab-builds-the-buyers-repair-from-a-diff), [D-P1-011](../../DECISIONS_P1.md#d-p1-011--runtime-admitted-list-beside-the-committed-approvedjson)

---

## Live Identities & Pinned M4 Session

- **ENSv2 Name (`sepolia`):** `bench402.eth` → `https://bench402.kronzter.dev/health` (derives `/builds` and `/runs`)
- **Tachi Signet (`tachi-signet-1`, EVM chain ID `1413695561`):**
  - `TestUSD`: `0x1a5bb9e9a5bbafc2798252174244488252ec132e` (6 decimals; fee `20000`, session budget `60000`, cap `2` runs)
  - `SessionGuard`: `0xef65be3595288ea84e261c83da91c860bc411094` (`leaseDuration = 240` s)
  - `Lab` (payee): `0x588311914d94e9dbef6e4d63961899ac8804dd37` (`labBalance` baseline: `20000` from M3)
  - `Buyer`: `0x791dac27b928c6e5d44aed88e1e47521a16f1eb4` (`buyerBalance` baseline outside session: `40000`)
  - **Pre-funded M4 Session (`Session 4`):** `sessionId = 4`, `budget = 60000`, `available = 60000`, `runCount = 0`, `liveReservations = 0`, `expiresAt = 1796618228` (open tx `bee3fa978642f3c5881ac4ea49492a8eb0008c688b4a14485697e9b1823b5173`)
- **Pinned Example Base:** `8354774b399a10b85958f195bffe9b5774083665` (`firmware/example/main/ble_adv.c` only, LF unified diff, max 40 changed lines)
- **Recipe:** `ble.adv`, expected name `LabSensor`, capture window `5000` ms

---

## 1. Pre-Rehearsal Gates & Windows Bench Setup (P1)

1. **Close out M3 P1 evidence:** Commit `evidence/p1/3/` host logs (`esptool.log`, `phases.log`, `scanner.log`, `uart-a.log` for `p2-m3-live-refund-01`, `p2-m3-live-refund-03`, `p2-m3-live-fail-01`), confirm 1 DUT flash for `p2-m3-live-fail-01`, update `TRACKER_P1.md`, and acknowledge `D-P2-010`.
2. **Schema & D-P1-009 signoff:** Review `schema/bench-v1.schema.json` (additive `build`/`count` branches + `D-P1-009` scoped to `FAIL / ADV_PAYLOAD_MALFORMED`) and verify locally on Windows with `verify.py`:
   ```powershell
   $PY = "C:\Users\harsh\.espressif\python_env\idf5.5_py3.11_env\Scripts\python.exe"
   & $PY firmware\runner\verify.py evidence\p1\4\local\build-led-empty-diff.json evidence\p1\4\local\build-repair-led.json evidence\p1\4\local\build-reject-cmake.json evidence\p1\4\local\count-led.json
   ```
   Acknowledge `D-P1-009` and `D-P2-014` in `DECISIONS_P1.md` / `DECISIONS_P2.md` before enabling live buyer builds.
3. **Update Windows host server (`C:\Users\harsh\proj\bench402`):**
   - Pull the M4 branch/commit and run `cd server && npm ci && npm run check && npm test`.
   - Set a strong private `BENCH402_BUILD_AUTH_TOKEN` in Windows `server` env / `.env` (distinct from `BENCH402_WORKER_AUTH_TOKEN`) and share `BENCH402_BUILD_AUTH_TOKEN` out-of-band with P2 for the private buyer MCP client.
   - Verify `firmware/runner/bench.json` `example.commit` is `8354774b399a10b85958f195bffe9b5774083665` and `firmware/runner/state/build-work` exists as a detached worktree.
4. **Start Windows service + tunnel and record baseline:**
   ```powershell
   $PY = "C:\Users\harsh\.espressif\python_env\idf5.5_py3.11_env\Scripts\python.exe"
   & $PY firmware\runner\bench.py health
   # Record exact UTC start time <UTC_START>, e.g. 2026-12-06T11:00:00Z
   & $PY firmware\runner\bench.py count --since <UTC_START>
   # Expect: count: 0
   ```
   Start `npm start` (with `BENCH402_RUNNER_MODE=hardware` and `BENCH402_BUILD_AUTH_TOKEN` set) and `cloudflared tunnel run bench402`.

---

## 2. Joined Rehearsal Sequence (Session 4)

### Step A — Live ENS & Health Verification (P2)
- Resolve `bench402.eth` live (`npm --prefix server run ens:resolve -- bench402.eth`) and verify `https://bench402.kronzter.dev/health` returns `hardwareDispatchAvailable: true`.
- Start a clean buyer workspace checked out at `8354774b399a10b85958f195bffe9b5774083665` with only `firmware/example/` accessible to the agent, and launch `npm --prefix server run buyer:mcp` pinned to `BUYER_SESSION_ID=4`.

### Step B — Run 1: Unmodified Example (`FAIL / ADV_NAME_MISSING`)
1. Coding agent calls MCP `resolve_lab` → `precheck_firmware({ diff: "" })` (`ADMITTED`) → `run_on_hardware({ buildId })`.
2. Private `lab:worker` (`npm --prefix server run lab:worker -- watch`) verifies the reservation, hashes frozen evidence, and settles `FAIL` (`+20,000` to `lab`).
3. **Record:** `base` (`8354774b...`), `diffSha256`, `buildId`, `admittedSha256`, `jobId`, `runId`, `reserveTx`, fresh primary packet (`020106`), UART excerpt (`advertising started`), `control.goldenBeaconSeen: true`, `evidenceHash` (independently recomputed via `rehashFrozenFile`), and `RunSettled(FAIL)` tx.

### Step C — Agent Edit & Run 2: Repaired Example (`PASS / ADV_NAME_MATCH`)
1. From the `ADV_NAME_MISSING` finding alone (no prepared patch copy), the coding agent edits `firmware/example/main/ble_adv.c`, generates an LF root-relative `git diff`, calls `precheck_firmware`, and calls `run_on_hardware` on `Session 4` (`ble.adv` / `LabSensor` / `5000` ms on the same boards).
2. Private `lab:worker` verifies `buildRecord` + `RunReserved` + measurement, freezes evidence, and settles `PASS` (`+20,000` to `lab`).
3. **Record:** Agent diff, distinct `imageSha256` (actual agent digest, not P1's prepared repair digest), `jobId`, `runId`, `reserveTx`, fresh primary packet containing `LabSensor`, UART excerpt, `evidenceHash` (recomputed), and `RunSettled(PASS)` tx.
4. **P1 pair verification:**
   ```powershell
   & $PY firmware\runner\verify.py --pair firmware\runner\state\jobs\<failJob>\result.json firmware\runner\state\jobs\<passJob>\result.json
   ```

### Step D — Execution Count & Third-Attempt Cap Simulation
1. **P1 before cap attempt:**
   ```powershell
   & $PY firmware\runner\bench.py count --since <UTC_START>
   # Expect: count = 2 (Run 1 FAIL + Run 2 PASS)
   ```
2. **P2 simulation-only 3rd-attempt cap check:**
   ```bash
   set -a && . ./.env && set +a
   npm --prefix server run buyer -- simulate-cap --name bench402.eth --session 4 --image built --build-id <buildId> --diff-sha256 <diffSha256> --digest <imageSha256>
   ```
   Verify HTTP `402` expiring quote returned (`simulationOnly: true`, zero quote slot held, zero broadcast), `evmCall` returns exact `RunCapExceeded()` (`0xcd270357`), and record calldata, `quoteId`, `quoteHash`, `jobId`, `sessionId`, observed block height/time, and raw revert.
3. **P1 after cap attempt (identical `--since <UTC_START>`):**
   ```powershell
   & $PY firmware\runner\bench.py count --since <UTC_START>
   # Expect: count = 2, identical jobs and digests, zero 3rd execution
   ```

### Step E — Session Close & Cleanup
1. **P2 closes Session 4:**
   ```bash
   set -a && . ./.env && set +a
   npm --prefix server run buyer -- close-session --name bench402.eth --session 4
   ```
   Verify `returnedAmount = 20000`, `lab` gained `+40,000` for M4 (`labBalance: 60000` including M3's `20000`), `buyerBalance: 60000`, `guardBalance: 0`.
2. **P1 restores/confirms `READY`:** `& $PY firmware\runner\bench.py health` → `READY`.

---

## 3. Contingency if `INFRA_ERROR` Occurs After Reserve

1. Retain all artifacts from the interrupted drill (`result.json`, `phases.log`, `scanner.log`, `uart-a.log`).
2. Let `lab:worker` execute automatic `refund(runId, reasonHash)` (or use `buyer claim-timeout` at/after `leaseDeadline` / `signet:reconcile` if a signer op is uncertain).
3. Close the affected session via `buyer close-session` once `liveReservations == 0`, open a fresh `60,000` session, and re-run Step B–E for a complete paid `FAIL` + `PASS` pair.
