# P2 → P1 Milestone 3 Operator Run Sheet (Joined Live Drills)

**Date:** 2026-12-06  
**Tested functional revision:** `6c10ed90dd00240ccee546d37558fb77dcba7d80` on `main`  
**Escrow policy reference:** [D-P2-010](../../DECISIONS_P2.md#d-p2-010--m3-automatic-escrow-settlement-and-refund), [D-P2-011](../../DECISIONS_P2.md#d-p2-011--extended-ens-agent-context-profile-and-health-stability-check), [D-P2-012](../../DECISIONS_P2.md#d-p2-012--live-sessionguard-deployment-and-240-s-immutable-lease)

## Ownership & Scope

- **P2 owns** the Windows service deployment (`server/`) configuration, the buyer CLI, and the private lab/buyer signers (held off the Windows host on P2's signer machine; the private lab worker pulls immutable job records from `https://bench402.kronzter.dev/internal/jobs` over authenticated TLS).
- **P1's required work** is bench operation and evidence capture using the existing firmware, Python runner (`firmware/runner/bench.py`), CLI, and bench v1 schema. **Do not modify firmware, runner, or schema.** P1 confirms the boards and provides fresh hardware evidence; P2 runs the buyer and private worker.

## Live Identities & Approved Images

- **ENSv2 name (Sepolia):** `bench402.eth` → `https://bench402.kronzter.dev/health` (derives `/runs`)
- **Tachi Signet (`tachi-signet-1`, EVM chain ID `1413695561`):**
  - `TestUSD`: `0x1a5bb9e9a5bbafc2798252174244488252ec132e` (6 decimals; fee `20000`, session budget `60000`)
  - `SessionGuard`: `0xef65be3595288ea84e261c83da91c860bc411094` (deploy tx `d32a473217fce12bed924c4312d582637cd527c09882fcb4d060e187188d6d86`, immutable `leaseDuration = 240` s)
  - `Lab` (payee): `0x588311914d94e9dbef6e4d63961899ac8804dd37`
  - `Buyer`: `0x791dac27b928c6e5d44aed88e1e47521a16f1eb4`
- **Approved demo builds (pass exact path; never rebuild):**
  - `firmware/approved/buggy.bin` — SHA-256 `517025618dc1329f5cef76d0f81ad21e9f6be087c8cf39beeace1585bb06d58c`
  - `firmware/approved/fixed.bin` — SHA-256 `e90211b4306dffa735141b8e69acf12051404450a5c9b6b2351e7fa82ad0e29a`

## 1. Windows Bench Host Setup, Preflight & Start/Stop

On P1's Windows host (no Signet/Sepolia signer keys or `.secrets/` on this host):

1. **Pull tested revision & verify approved builds:**

```powershell
cd C:\Users\harsh\proj\bench402
git pull origin main
git rev-parse HEAD   # expect 6c10ed90dd00240ccee546d37558fb77dcba7d80 (or later M3 commit)
Get-FileHash firmware\approved\buggy.bin -Algorithm SHA256
Get-FileHash firmware\approved\fixed.bin -Algorithm SHA256
```

2. **Check bench health & ESP-IDF Python directly:**

```powershell
$PY = "C:\Users\harsh\.espressif\python_env\idf5.5_py3.11_env\Scripts\python.exe"
& $PY firmware\runner\bench.py health
# Expect: {"version":1,"source":"hardware","command":"health","benchId":"bench402-01","status":"READY"}
# Board B status LED should blink green (idle).
```

3. **Verify Node host locks, atomic persistence, secret-free runner env, stop/restart, and same-ID reconciliation in fixture mode BEFORE enabling live dispatch:**

```powershell
cd server
npm ci
npm run check
npm test
npm run bench:verify-host
```

Confirm `fixtureHostVerified: true` and `replayedOnRestart: true` before starting hardware mode.

4. **Start the Windows lab service (`PORT=4020`, `127.0.0.1` loopback) and Cloudflare tunnel:**

Stop any prior read-only status server first, then start `server/` with one persistent `BENCH402_JOB_DIR` and the shared `BENCH402_WORKER_AUTH_TOKEN` (received out-of-band from P2; never commit or paste in logs):

```powershell
# Stop existing node status server if running
Get-NetTCPConnection -LocalPort 4020 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess }

$env:HOST = "127.0.0.1"
$env:PORT = "4020"
$env:BENCH402_RUNNER_MODE = "hardware"
$env:BENCH402_RUNNER_EXE = "C:\Users\harsh\.espressif\python_env\idf5.5_py3.11_env\Scripts\python.exe"
$env:BENCH402_JOB_DIR = "C:\Users\harsh\proj\bench402\server\.bench-jobs"
$env:BENCH402_GUARD_CONTRACT = "0xef65be3595288ea84e261c83da91c860bc411094"
$env:BENCH402_TOKEN_CONTRACT = "0x1a5bb9e9a5bbafc2798252174244488252ec132e"
$env:BENCH402_LAB_ADDRESS = "0x588311914d94e9dbef6e4d63961899ac8804dd37"
$env:BENCH402_PUBLIC_ORIGIN = "https://bench402.kronzter.dev"
$env:BENCH402_WORKER_AUTH_TOKEN = "<shared-worker-bearer-token>"
npm start
```

In a second terminal, confirm `cloudflared tunnel run bench402` is running and check locally + externally:

```powershell
curl.exe -s http://127.0.0.1:4020/health
curl.exe -s https://bench402.kronzter.dev/health
# Expect: {"service":"bench402","benchId":"bench402-01","recipe":"ble.adv","hardwareDispatchAvailable":true}
```

**Stop command (if needed):** `Ctrl+C` in the `npm start` terminal (or `Get-NetTCPConnection -LocalPort 4020 -State Listen | ForEach-Object { Stop-Process -Id $_.OwningProcess }`).

---

## 2. Joined Live Drill 1 — Infrastructure Refund First (`p2-m3-live-refund-01`)

1. **Preconditions:**
   - Buyer `0x791dac27...1eb4` holds `60,000` atomic units of `TestUSD` (`0.06 TestUSD`) and spendable Signet sats.
   - `bench.py health` and `https://bench402.kronzter.dev/health` both report ready (`hardwareDispatchAvailable: true`).
2. **Reserve & cue:**
   - P2 opens Session 1 (`60,000` budget), requests quote for `jobId: p2-m3-live-refund-01` (`buggy.bin`), reserves `20,000`, and tells P1: **"Reservation verified for `p2-m3-live-refund-01`, `runId=<N>`, `reserveTx=<hash>` — dispatching now."**
3. **Capture-phase disconnect cue (P1 action):**
   - P2 submits `POST /runs` with `X-PAYMENT` for `p2-m3-live-refund-01`.
   - Watch Board B's status LED (or `firmware/runner/state/jobs/p2-m3-live-refund-01/phases.log`):
     - `CLAIMED` → `GOLDEN_OK` (~15 s) → `FLASHED` (~25 s) → **Board B LED turns solid BLUE** (capture window active for 5 s).
     - **Unplug Board B by hand ~2 s after the LED turns solid blue** (inside the 5 s capture window).
   - Runner records `INFRA_ERROR / CAPTURE_INTERRUPTED` and performs best-effort golden restore on Board A (`meta.json`: `bestEffortRestore`).
4. **Automatic refund & session close (P2 action):**
   - P2's private worker pulls `p2-m3-live-refund-01` from `/internal/jobs/p2-m3-live-refund-01`, freezes & hashes the refund reason record (`bench402.refund.v1`), and calls `refund(runId, reasonHash)`.
   - Both confirm `RunRefunded` committed and buyer balance increased `+20,000`.
   - P2 calls `closeSession(sessionId=1)` and confirms `+40,000` unspent returned (buyer balance back to `60,000`).
5. **Restore & verify READY (P1 action):**
   - Reconnect Board B to USB.
   - Confirm Board B blinks green idle and run:
     ```powershell
     & $PY firmware\runner\bench.py health
     ```
     Expect `READY` before Drill 2 begins.

---

## 3. Joined Live Drill 2 — Paid Physical FAIL + Duplicate Delivery (`p2-m3-live-fail-01`)

1. **Preconditions:**
   - Fresh `ens:resolve -- bench402.eth` passes.
   - Buyer holds recovered `60,000` `TestUSD` and bench is `READY`.
2. **Reserve & duplicate delivery (P2 action):**
   - P2 opens Session 2 (`60,000` budget), requests quote for `jobId: p2-m3-live-fail-01` (`buggy.bin`, SHA-256 `517025618dc1329f5cef76d0f81ad21e9f6be087c8cf39beeace1585bb06d58c`), and reserves `20,000`.
   - P2 sends `POST /runs` with `X-PAYMENT` using retry ID `p2-m3-live-fail-01`, and **immediately repeats the identical `POST /runs` request with the same `jobId` and `X-PAYMENT` header** (testing duplicate delivery).
   - P2 tells P1: **"Reservation verified & duplicate delivered for `p2-m3-live-fail-01`, `runId=<N>` — do not touch boards."**
3. **Hardware execution & evidence (P1 action):**
   - Bench runs `buggy.bin` once (~44.6 s), captures `FAIL / ADV_NAME_MISSING`, and restores golden firmware on Board A.
   - P1 verifies in `firmware/runner/state/jobs/p2-m3-live-fail-01/`:
     - `phases.log` shows `CLAIMED → GOLDEN_OK → FLASHED → OBSERVED → RESTORED → DONE`
     - `esptool.log` shows **exactly one** `buggy.bin` flash plus golden restore (zero second flash from duplicate delivery)
     - `uart-a.log`, `scanner.log`, `result.json`, `request.json`, `control.json`, `meta.json` are complete.
4. **Automatic settlement & M4 carryover (P2 action):**
   - P2's private worker freezes & hashes `bench402.evidence.v1`, calls `settle(runId, Outcome.Fail (2), evidenceHash)`, and publishes the committed envelope.
   - Both verify `RunSettled(FAIL)` with matching `evidenceHash`, `+20,000` to lab (`40,000` remaining in Session 2; `runCount = 1`, `1` run remaining for M4). Record Session 2 `sessionId` and `expiresAt`.

---

## 4. Expected Evidence Paths

- **P1 hardware evidence (committed by P1):** `evidence/p1/3/`
  - `evidence/p1/3/jobs/p2-m3-live-refund-01/` (`request.json`, `result.json`, `phases.log`, `uart-a.log`, `esptool.log`, `control.json`, `meta.json`)
  - `evidence/p1/3/jobs/p2-m3-live-fail-01/` (`request.json`, `result.json`, `phases.log`, `scanner.log`, `uart-a.log`, `esptool.log`, `control.json`, `meta.json`)
  - `evidence/p1/3/README.md` (commands, timestamps, duplicate-flash count = 1, human check)
- **P2 chain & HTTP evidence (committed by P2):** `evidence/p2/3/` (joined receipts, tx links, frozen hashes, balance deltas, host verification logs).

---

## 5. Recovery to Golden & Connectivity-Loss Resume Procedure

- **Board recovery to golden (P1):** If a run ends with `RESTORE_FAILED` or Board A fails to advertise the golden control beacon, run:
  ```powershell
  & $PY firmware\runner\bench.py health
  # If UNAVAILABLE after reconnecting B, flash golden manually:
  idf.py -C firmware\golden flash
  & $PY firmware\runner\bench.py health
  ```
- **Windows server / tunnel drop (P1):** Restart `npm start` against the **same** `BENCH402_JOB_DIR` (`server/.bench-jobs`) and restart `cloudflared tunnel run bench402`. Check any unresolved job with:
  ```powershell
  cd server
  npm run bench -- status --job <jobId>
  # Only if unresolved after runner/process crash:
  npm run bench -- reconcile --job <jobId>
  ```
- **Buyer / Signet worker drop (P2):** **Never** allocate a new `jobId` or send a new `reserve`/`settle`/`refund` after an interrupted send:
  - Reconcile any pending Signet journal entry by its original `.signed.json`: `npm run signet:reconcile -- <path/to/op.signed.json>`.
  - Re-run buyer retry with the **exact same** `--job <jobId>` (`npm run buyer -- buy --name bench402.eth --image buggy --job <same-id> --session <same-session>`).
  - Re-run worker against the **exact same** `--job <jobId>` (`npm run lab:worker -- once --job <same-id>`).
  - If a reservation's 240 s lease expires before settlement, buyer runs `npm run buyer -- claim-timeout --name bench402.eth --run <runId>`.
