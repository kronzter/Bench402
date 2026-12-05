# P2 Milestone 3 Evidence Index

**Status:** P2 Signet deployment, Sepolia ENS update, local/Anvil checks, and live joined drills (`LIVE_TESTNET + LIVE_HARDWARE`) verified and committed; P1 physical bench logs under [P1 M3 evidence](../../p1/3/README.md) (`esptool.log`, `phases.log`, `scanner.log`, `uart-a.log` for `p2-m3-live-refund-01`, `p2-m3-live-refund-03`, and `p2-m3-live-fail-01`) remain on the Windows host awaiting P1 commit and `D-P2-010` acknowledgement.

## Scope & Environment Attribution

- **Code & live drill revision:** `604df44` (`main`; drill proof JSONs recorded at `5530412`; post-review server hardening & doc fixes verified locally/Anvil at current HEAD)
- **Contract / ENS setup revision:** `d39b583` (`SessionGuard` Signet deployment & Sepolia `bench402.eth` update)
- **Tool versions (verified `2026-12-05T22:13:55Z`):**
  - `node`: `v25.2.1`
  - `npm`: `11.7.0`
  - `forge`: `1.10.1` (`Commit SHA: 7c15a1dd0ca75f2b4d6d7961ac55aacbe5cf6378`)
  - `@tachibtc/tachi-sdk-ts`: `0.3.0`, `viem`: `2.58.10` (see [server/package.json](../../../server/package.json))
- **Security hygiene:** No private keys, vault files, `.env` entries, `BENCH402_WORKER_AUTH_TOKEN`, or signed wire transactions (`*.signed.json`) appear in tracked artifacts.

---

## Summary Index

| Layer | Environment | Tested Revision | Result | Primary Artifact / Proof |
| :--- | :--- | :--- | :--- | :--- |
| Contracts (`TestUSD`, `SessionGuard`) | `LOCAL_PASS` | Post-review HEAD | 26 / 26 Forge tests (`fuzz-runs 512`) + `forge fmt --check` pass | [SessionGuard.sol](../../../contracts/src/SessionGuard.sol) |
| Server typecheck & unit/integration tests | `LOCAL_PASS` | Post-review HEAD | `tsc --noEmit` + 59 / 59 tests pass (incl. duplicate `POST /runs`, 0-retry refusal, BUSY slot retention, crash/reconcile recovery) | [server/src/lab-service.ts](../../../server/src/lab-service.ts) |
| Real-client Anvil E2E harness | `LOCAL_PASS` (Anvil only) | Post-review HEAD | M2 (`anvil-check.ts`) + M3 (`anvil-m3-check.ts`) pass (0-tx refusal, refund, `RunCapExceeded` revert, timeout `deadline-1` vs `deadline`) | [server/src/anvil-m3-check.ts](../../../server/src/anvil-m3-check.ts) |
| Sepolia `bench402.eth` discovery & HTTPS health | `LIVE_TESTNET` + `LIVE_HARDWARE` | `d39b583` / `604df44` | Published block `12278082` ([ens-profile-proof.json](ens-profile-proof.json) snapshot recorded at `d39b583` with `hardwareDispatchAvailable: false`); live `ens:resolve` validates ENSIP-11 (`3561179209`), `agent-context`, and `https://bench402.kronzter.dev/health` (`hardwareDispatchAvailable: true` after M3 enablement) | [ens-profile-proof.json](ens-profile-proof.json) |
| `SessionGuard` Signet deploy | `LIVE_TESTNET` | `d39b583` | Committed at `0xef65be3595288ea84e261c83da91c860bc411094` (height `2094814`, `leaseDuration = 240` s) | [guard-deploy-proof.json](guard-deploy-proof.json) |
| Drill 1 (initial): `p2-m3-live-refund-01` | `LIVE_TESTNET + LIVE_HARDWARE` | `604df44` | Session 1, Run 1: restore serial disconnect -> `INFRA_ERROR / RESTORE_FAILED` -> automatic `RunRefunded` + `SessionClosedEvent` (`buyer: 60000`, `lab: 0`, `guard: 0`) | [drill-1-refund.json](drill-1-refund.json) |
| Drill 1 (re-run): `p2-m3-live-refund-03` | `LIVE_TESTNET + LIVE_HARDWARE` | `604df44` | Session 2, Run 2: Board B unplugged mid-capture -> `INFRA_ERROR / CAPTURE_INTERRUPTED` -> automatic `RunRefunded` + `SessionClosedEvent` (`buyer: 60000`, `lab: 0`, `guard: 0`) | [drill-1-capture-interrupted.json](drill-1-capture-interrupted.json) |
| Drill 2: `p2-m3-live-fail-01` + duplicate replay | `LIVE_TESTNET + LIVE_HARDWARE` | `604df44` | Session 3, Run 3: two identical paid `POST /runs` -> single ~45s `buggy.bin` run -> `FAIL / ADV_NAME_MISSING` -> automatic `RunSettled(FAIL)` (`buyer: 0`, `lab: 20000`, `guard: 40000` left in Session 3 for M4) | [drill-2-paid-fail.json](drill-2-paid-fail.json) |
| P1 bench logs (`p2-m3-*`) | `LIVE_HARDWARE` (Windows host) | `4a7da6b` / `604df44` | Live bench runs observed via public `/runs/:jobId` and P1 terminal (`INFRA_ERROR`, Board B recovery, `ADV_NAME_MISSING`); **raw host logs awaiting P1 commit** | [evidence/p1/3/README.md](../../p1/3/README.md) |

---

## Live Identities & Permalinks

- **ENSv2 Name (Sepolia):** `bench402.eth` (Resolver [`0x12216957D95e3Cc6d7ef902b7db5553406A07A84`](https://sepolia.etherscan.io/address/0x12216957D95e3Cc6d7ef902b7db5553406A07A84))
  - Publish Tx: [`0x1b86e34216c361b47dffa73c4f123332a6f65853ab0f80dd8f916c49c4c75af4`](https://sepolia.etherscan.io/tx/0x1b86e34216c361b47dffa73c4f123332a6f65853ab0f80dd8f916c49c4c75af4) (block `12278082`)
  - Endpoint: `https://bench402.kronzter.dev/health` (derives `https://bench402.kronzter.dev/runs`)
- **Network:** `tachi-signet-1` (`chainId: 1413695561`)
- **`TestUSD` Contract:** `0x1a5bb9e9a5bbafc2798252174244488252ec132e` (6 decimals; fee `20000`, session budget `60000`)
- **`SessionGuard` Contract:** `0xef65be3595288ea84e261c83da91c860bc411094` (`leaseDuration = 240` s; [SessionGuard.sol](../../../contracts/src/SessionGuard.sol))
  - Deploy Tx: [`d32a473217fce12bed924c4312d582637cd527c09882fcb4d060e187188d6d86`](https://signet.tachibtcscan.com/tx/d32a473217fce12bed924c4312d582637cd527c09882fcb4d060e187188d6d86) (height `2094814`, `gasUsed: 823076`, `feeSats: 824`, `runtimeBytes: 3534`)
- **Participants:**
  - `lab` (ENS coin type `3561179209` / payee): `0x588311914d94e9dbef6e4d63961899ac8804dd37`
  - `buyer`: `0x791DaC27B928c6e5d44aED88e1e47521A16F1eB4`
- **Approved `buggy.bin` SHA-256:** `517025618dc1329f5cef76d0f81ad21e9f6be087c8cf39beeace1585bb06d58c`
- **Physical Bench Identity (Bench `bench402-01`):** DUT `48A03DE15D6DEF1196E7CEA7C169B110` (`94:A9:90:1C:80:52`), Instrument `1E368FA51D6DEF11A650CDA7C169B110`

---

## Independent Verification Traces (`LIVE_TESTNET + LIVE_HARDWARE`)

### Drill 1 (Initial): `p2-m3-live-refund-01` (`INFRA_ERROR / RESTORE_FAILED` -> `RunRefunded`)

- **Artifact:** [drill-1-refund.json](drill-1-refund.json)
- **Chain trace:**
  1. Resolved `bench402.eth` -> `https://bench402.kronzter.dev/health` -> `runsUrl: https://bench402.kronzter.dev/runs` (`token: 0x1a5bb9...132e`, `guard: 0xef65be...1094`, `payee: 0x588311...dd37`).
  2. `Session 1` opened (`openSession(60000)` tx [`b73f65899450646b36723974a86a1ee7537ca467d6bd64a1999b6737377b6a93`](https://signet.tachibtcscan.com/tx/b73f65899450646b36723974a86a1ee7537ca467d6bd64a1999b6737377b6a93), height `2095584`, `budget: 60000`, `expiresAt: 1796510823`).
  3. Unpaid `POST /runs` returned HTTP `402` quote with `quoteHash: 0x8654a90b80749f52dac871609c8229bad3132dbc93c68244998d390c4e06c5be`, `jobIdHash: 0x7709cd4b688b0faf42eeb69dc7e4bbefd7efcb95a4c4caec78fdeae3d3dc32f3`, approved SHA-256 `517025618dc1329f5cef76d0f81ad21e9f6be087c8cf39beeace1585bb06d58c`, `amount: 20000`.
  4. Buyer verified quote terms locally and committed `reserve(1, ...)` (tx [`3a9941aec99c09a260c7782077e06a41cfbb897240ac1af918cf1c569f8a22a8`](https://signet.tachibtcscan.com/tx/3a9941aec99c09a260c7782077e06a41cfbb897240ac1af918cf1c569f8a22a8), height `2095631`, `runId: 1`, `leaseDeadline: 1796507722`). Server verified on-chain `RunReserved` at `2026-12-05T21:51:31.850Z` before bench dispatch.
  5. Bench serial connection dropped during golden restore (`completedAt: 2026-12-05T21:52:15.688Z`), emitting `INFRA_ERROR` / `RESTORE_FAILED`. Because capture completed prior to restore failure, `drill-1-refund.json` records `flashedSha256: 517025618dc1329f5cef76d0f81ad21e9f6be087c8cf39beeace1585bb06d58c` and 43 primary capture packets (unlike `p2-m3-live-refund-03`, where mid-capture unplug omitted `flashedSha256` and `capture`).
  6. Private lab worker froze `frozenRefundReason` -> `reasonHash: 0x90196fb56f574a68554685241f0a786b653829ae1fb431103fb390eb07c411f0`, and committed `SessionGuard.refund(1, reasonHash)` -> `RunRefunded` (tx [`34ccbe7d4ee1c12d9fec959d695d7de024542d77bb29a222e7c2e766e7fe8750`](https://signet.tachibtcscan.com/tx/34ccbe7d4ee1c12d9fec959d695d7de024542d77bb29a222e7c2e766e7fe8750), height `2095699`, `settledAt: 2026-12-05T21:57:19.919Z`), transferring `20000` directly to buyer's wallet.
  7. Buyer closed Session 1 (`closeSession(1)` tx [`63ddfd7f40fd0afe494a3872bdc7415d35dcb044407f26378f9b5bd4be8ec50b`](https://signet.tachibtcscan.com/tx/63ddfd7f40fd0afe494a3872bdc7415d35dcb044407f26378f9b5bd4be8ec50b), height `2095702`, `SessionClosedEvent(returnedAmount: 40000)`).
  8. **Balances after Session 1 close:** `buyer: 60000`, `lab: 0`, `guard: 0` (net `0` fee charged on `INFRA_ERROR`).

### Drill 1 (Clean Mid-Capture Unplug Re-run): `p2-m3-live-refund-03` (`INFRA_ERROR / CAPTURE_INTERRUPTED` -> `RunRefunded`)

- **Artifact:** [drill-1-capture-interrupted.json](drill-1-capture-interrupted.json)
- **Chain trace:**
  1. `Session 2` opened (`openSession(60000)` tx [`1c04a6a6ccee6365e281c0e4a14550a2491b3b28c99b9288050922bd1d1ce94c`](https://signet.tachibtcscan.com/tx/1c04a6a6ccee6365e281c0e4a14550a2491b3b28c99b9288050922bd1d1ce94c), height `2095760`, `expiresAt: 1796511738`).
  2. `POST /runs` HTTP `402` quote: `quoteHash: 0xb9cfc3f8c00974a1c2649afe35ce945ba24cdce36e3e18e3e69672454aabd5d3`, `jobIdHash: 0x0a5b5abcf78e0d279c1b1501e7dd80375ffeec165805ceb91e5d284f05803806`, approved SHA-256 `517025618dc1329f5cef76d0f81ad21e9f6be087c8cf39beeace1585bb06d58c`, `amount: 20000`.
  3. Buyer reserved `runId: 2` (tx [`d043de03486fa6c5b194164f43df1430c3ac6d1e0464bc5e2562c97cb15a72db`](https://signet.tachibtcscan.com/tx/d043de03486fa6c5b194164f43df1430c3ac6d1e0464bc5e2562c97cb15a72db), height `2095794`, `leaseDeadline: 1796508564`, server-verified `2026-12-05T22:05:34.265Z`).
  4. P1 intentionally unplugged Board B (`1E368FA51D6DEF11A650CDA7C169B110`) mid-capture (`completedAt: 2026-12-05T22:06:12.754Z`), producing `INFRA_ERROR` / `CAPTURE_INTERRUPTED`, then plugged Board B back in and restored `https://bench402.kronzter.dev/health` -> `hardwareDispatchAvailable: true`.
  5. Worker froze `frozenRefundReason` -> `reasonHash: 0x997494129560807cdcb563bf8bb50e402f650efbe50c050a7e31494c3e0fd025` and committed `RunRefunded` (tx [`c6d629e35ae6a2c9578bc4ac066bc75d82f74370b8ab80c203759124cec0672c`](https://signet.tachibtcscan.com/tx/c6d629e35ae6a2c9578bc4ac066bc75d82f74370b8ab80c203759124cec0672c), height `2095817`, `settledAt: 2026-12-05T22:07:30.702Z`).
  6. Buyer closed Session 2 (`closeSession(2)` tx [`74cfe2c881a66fd217d19dded25511934a809cb8910b2fa92d67def04e225b9d`](https://signet.tachibtcscan.com/tx/74cfe2c881a66fd217d19dded25511934a809cb8910b2fa92d67def04e225b9d), height `2095820`, `SessionClosedEvent(returnedAmount: 40000)`).
  7. **Balances after Session 2 close:** `buyer: 60000`, `lab: 0`, `guard: 0`.

### Drill 2: `p2-m3-live-fail-01` (Paid Physical `FAIL` + Duplicate Replay -> `RunSettled`)

- **Artifact:** [drill-2-paid-fail.json](drill-2-paid-fail.json)
- **Chain trace:**
  1. Re-resolved `bench402.eth` after Board B reconnect (`hardwareDispatchAvailable: true`).
  2. `Session 3` opened (`openSession(60000)` tx [`e36dddd2bd40e492534236863cbbcc8ae8a69e255dcfec9174ef29fbfaf10fd4`](https://signet.tachibtcscan.com/tx/e36dddd2bd40e492534236863cbbcc8ae8a69e255dcfec9174ef29fbfaf10fd4), height `2095831`, `budget: 60000`, `expiresAt: 1796512105`).
  3. `POST /runs` HTTP `402` quote: `quoteHash: 0xf4af23f8b779ed36039ed93a26bf12a21bf6c7b6d0b72eb6ec1afa962a520582`, `jobIdHash: 0x8a745f995d18a4e704bcdb66c55ecfe395d82efdc274fabc28ad0a47ba058c90`, approved SHA-256 `517025618dc1329f5cef76d0f81ad21e9f6be087c8cf39beeace1585bb06d58c`, `amount: 20000`.
  4. Buyer reserved `runId: 3` (tx [`00f80a9c7a269f6d6caf9bbc8159728b37b8413b3cfbb46e45dfe0318d066cd6`](https://signet.tachibtcscan.com/tx/00f80a9c7a269f6d6caf9bbc8159728b37b8413b3cfbb46e45dfe0318d066cd6), height `2095840`, `leaseDeadline: 1796508802`, server-verified `2026-12-05T22:09:31.026Z`).
  5. **Duplicate `POST /runs` delivery:** Two identical paid requests with `jobId: p2-m3-live-fail-01` and identical `X-PAYMENT` completed with the exact same `capture.startedAt: 2026-12-05T22:09:56.533Z` and `completedAt: 2026-12-05T22:10:16.632Z` (single 5000 ms capture window, `control.goldenBeaconSeen: true`, `flashedSha256: 517025618dc1329f5cef76d0f81ad21e9f6be087c8cf39beeace1585bb06d58c`, 43 primary packets `020106` from `94:A9:90:1C:80:52`, `outcome: FAIL`, `finding.code: ADV_NAME_MISSING`). Zero-additional-execution serialization is verified locally in [server/test/lab-service.test.ts](../../../server/test/lab-service.test.ts); physical flash count = `1` in host `esptool.log` awaits P1's [evidence/p1/3/](../../p1/3/README.md) commit.
  6. Worker froze `frozenEvidence` -> `evidenceHash: 0x8519343f3d4099f588d3a65952ed4da9f99224074a0d8af116364ffa40141c11` and committed `SessionGuard.settle(3, 2, evidenceHash)` -> `RunSettled(runId: 3, outcome: 2)` (tx [`2e256008af1373709af7781430a18ac93e997944edeb88531ac0730cb95786c8`](https://signet.tachibtcscan.com/tx/2e256008af1373709af7781430a18ac93e997944edeb88531ac0730cb95786c8), height `2095852`, `settledAt: 2026-12-05T22:10:31.237Z`).
  7. **Balances & M4 carryover after Drill 2:** `buyer: 0`, `lab: 20000`, `guard: 40000`. Session 3 remains open for M4 (`available: 40000`, `expiresAt: 1796512105`, `runCount: 1`, `liveReservations: 0`, `closed: false`).

---

## Re-run Checks & Wallet-Free Reproduction Commands

### 1. Local contracts (`LOCAL_PASS`, `2026-12-05T22:37Z`)
- **cwd:** `/home/arnav/bench402/contracts`
- **Command:** `forge fmt --check && forge test --fuzz-runs 512`
- **Observed:** `0 failed, 0 skipped` across 26 tests (`TestUSDTest`: 6, `SessionGuardTest`: 20, including `testFuzzTransferConservation` and `testFuzzTerminalConservation` at 512 runs).
- **Limitation:** Pure EVM simulation in Foundry; does not test Signet network latency or serial hardware.

### 2. Server typecheck, unit/integration suite, and Anvil E2E (`LOCAL_PASS`, `2026-12-05T22:37Z`)
- **cwd:** `/home/arnav/bench402`
- **Command:** `npm --prefix server run check && npm --prefix server test`
- **Observed:** `tsc --noEmit` clean; `59` tests passed, `0` failed, `0` skipped (`duration_ms 5168.780593`, incl. malformed URL handling, `BUSY` slot lock until refund envelope, buyer reconcile retry, and worker publish retry).
- **Command:** `npm --prefix server run bench:verify-host`
- **Observed:** `fixtureHostVerified: true`, `replayedOnRestart: true`.
- **Command:** `npm --prefix server run test:anvil`
- **Observed:** `anvil-check.ts` and `anvil-m3-check.ts` passed (`LOCAL_PASS` / `ANVIL_M3`: client refusal 0 tx, post-reserve refund, `RunCapExceeded` simulation vs committed revert, `deadline - 1` vs `exact deadline` timeout claim, competing worker skip, exact balances `lab=40000`, `buyer=140000`, `guard=0`).
- **Limitation:** Uses Anvil and `mock-bench.sh` / fixture lab sources for local boundary coverage (buyer timeout path and pending-operation crash recovery are proved in Anvil + server tests rather than forced live on Signet).

### 3. Wallet-free live ENS, HTTP `/runs`, Signet state, and hash reproduction (`LIVE_TESTNET + LIVE_HARDWARE`, `2026-12-05T22:15Z–22:17Z`; tunnel status `22:38Z`)
Any reader without Signet/Sepolia wallets or worker bearer tokens can reproduce discovery, public run records (when P1's Cloudflare Tunnel is active — live drill verification ran at `22:15Z`; at `22:38Z` the tunnel was offline with Cloudflare error `1033`), on-chain contract/session/run state, and evidence/reason digests:

```bash
# 1. Resolve bench402.eth live on Sepolia and verify live HTTPS /health identity match
npm --prefix server run ens:resolve -- bench402.eth

# 2. Fetch the public completed run record from the Windows lab host
curl -sS https://bench402.kronzter.dev/runs/p2-m3-live-fail-01

# 3. Verify evidenceHash and reasonHash against canonical frozen UTF-8 JSON bytes
cd server && node --import tsx -e '
import fs from "node:fs";
import { hashFrozenUtf8 } from "./src/evidence-hash.ts";
for (const f of ["../evidence/p2/3/drill-1-refund.json", "../evidence/p2/3/drill-1-capture-interrupted.json", "../evidence/p2/3/drill-2-paid-fail.json"]) {
  const j = JSON.parse(fs.readFileSync(f, "utf8"));
  const expected = j.reasonHash ?? j.evidenceHash;
  const actual = hashFrozenUtf8(JSON.stringify(j.frozenRefundReason ?? j.frozenEvidence, null, 2) + "\n");
  console.log(j.jobId, { matches: actual === expected, actual });
}'
```

And to independently verify Signet deployment bytecode, `sessions(1..3)`, `runs(1..3)`, `TestUSD` balances, and committed `RunRefunded` / `RunSettled` receipts (observed at height `2095936` on `2026-12-05T22:16Z`):

```bash
cd server && node --import tsx -e '
import fs from "node:fs";
import { encodeFunctionData, decodeFunctionResult, parseAbi } from "viem";
import { client, verifyNetwork, guardRead, verifyGuardDeploy, verifyGuardTx } from "./src/signet.ts";

const c = client();
console.log("network:", await verifyNetwork(c));
const deploy = JSON.parse(fs.readFileSync("../evidence/p2/3/guard-deploy-proof.json", "utf8"));
console.log("deploy:", (await verifyGuardDeploy(c, deploy)).state);
for (const sid of [1n, 2n, 3n]) console.log("session", sid.toString(), await guardRead(c, deploy.contract, "sessions", [sid]));
for (const rid of [1n, 2n, 3n]) console.log("run", rid.toString(), await guardRead(c, deploy.contract, "runs", [rid]));
const abi = parseAbi(["function balanceOf(address) view returns (uint256)"]);
for (const [k, a] of [["buyer", "0x791DaC27B928c6e5d44aED88e1e47521A16F1eB4"], ["lab", deploy.lab], ["guard", deploy.contract]]) {
  const r = await c.evmCall({ to: deploy.token, data: encodeFunctionData({ abi, functionName: "balanceOf", args: [a] }) });
  console.log("balance", k, decodeFunctionResult({ abi, functionName: "balanceOf", data: r.return_data }).toString());
}
for (const [label, hash] of [
  ["drill-1-refund", "34ccbe7d4ee1c12d9fec959d695d7de024542d77bb29a222e7c2e766e7fe8750"],
  ["drill-1-capture-interrupted", "c6d629e35ae6a2c9578bc4ac066bc75d82f74370b8ab80c203759124cec0672c"],
  ["drill-2-paid-fail", "2e256008af1373709af7781430a18ac93e997944edeb88531ac0730cb95786c8"],
]) {
  const tx = await verifyGuardTx(c, { contract: deploy.contract, hash });
  console.log(label, tx.state, tx.events);
}'
```

---

## AI Assistance & Human Verification Log

- **AI assistance:** Google DeepMind / Antigravity coding agent implemented M3 Solidity (`SessionGuard`), TypeScript escrow/discovery/buyer/worker modules, local/Anvil test suites, live Signet deployment & Sepolia ENSv2 updates, joined live CLI orchestration, and evidence/handover documentation.
- **Human verification (`2026-12-05T21:50Z–22:17Z` UTC):**
  - **P1 bench owner (`harsh` / `@kronzter`, Windows bench host):** Configured Cloudflare Tunnel (`https://bench402.kronzter.dev`), set `BENCH402_ENABLE_HARDWARE=1` + private `BENCH402_WORKER_AUTH_TOKEN`, started `npm start` on Windows with physical ESP32-S3 boards (`bench402-01`), triggered physical disconnects during Drill 1 (`p2-m3-live-refund-01` -> observed `INFRA_ERROR` job state; `p2-m3-live-refund-03` -> unplugged Board B mid-capture then re-plugged and confirmed recovery), and verified host readiness before Drill 2 (`p2-m3-live-fail-01`).
  - **P2 operator (`arnav`, Linux signer/buyer workstation):** Supplied private Signet buyer/lab vault files locally (`BUYER_SIGNER_FILE`, `TACHI_SIGNER_FILE`), generated and delivered `BENCH402_WORKER_AUTH_TOKEN` out-of-band, authorized live `SessionGuard` deploy + Sepolia ENS update + Drill 1 / Drill 2 Signet transactions, and reviewed test and explorer outputs.
