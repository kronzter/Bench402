# P2 Milestone 4 Evidence Index

**Status:** `LIVE_TESTNET` (Session 4 funded) + `LOCAL_PASS` (schema, `/builds` admission, stdio MCP, `simulationOnly` cap check, Anvil M4 E2E, Forge fuzz). **Joined `LIVE_HARDWARE + LIVE_TESTNET` agent rehearsal and completion handover (`docs/handover/YYYY-MM-DD-p2-to-p1-after-m4.md`) are pending:**
1. P1 M3 closeout commit ([evidence/p1/3/](../../p1/3/README.md)) and `D-P2-010` acknowledgement.
2. P1 schema signoff on [schema/bench-v1.schema.json](../../../schema/bench-v1.schema.json) (`build`/`count` branches + [D-P1-009](../../../DECISIONS_P1.md#d-p1-009--empty-advertising-payload-cannot-be-recorded-in-bench-v1) / [D-P2-014](../../../DECISIONS_P2.md#d-p2-014--additive-buildcount-schema-d-p1-009-scope-authenticated-builds-simulation-only-cap-quote-and-stdio-mcp)).
3. P1 Windows bench host back online (`https://bench402.kronzter.dev/health` returned HTTP `530` at `2026-12-06T04:27Z`), updated with P2's M4 server and `BENCH402_BUILD_AUTH_TOKEN`, followed by the joined rehearsal in [the M4 operator run sheet](../../../docs/handover/2026-12-06-p2-to-p1-m4-run-sheet.md).

---

## Scope, Environment & Tool Versions

- **Branch / tested revision:** `feat/p2-milestone-4` (`456c227`, branched from `main` at `7e38a99d`)
- **Tool versions (verified `2026-12-06T04:25Z`–`05:14Z`):**
  - `node`: `v25.2.1`
  - `python3`: `Python 3.12.3` (`jsonschema`)
  - `forge` / `anvil`: `1.10.1` (`7c15a1dd0ca75f2b4d6d7961ac55aacbe5cf6378`)
  - `@tachibtc/tachi-sdk-ts`: `0.3.0`, `viem`: `2.58.10`, `ajv`: `8.20.0`, `ajv-formats`: `3.0.1`
- **Security hygiene:** Zero private keys, `.secrets/`, `.env` values, `BENCH402_BUILD_AUTH_TOKEN`, `BENCH402_WORKER_AUTH_TOKEN`, or signed wire journals (`*.signed.json`) are published here.

---

## Summary Index

| Layer | Environment | Tested Revision | Result | Primary Artifact / Proof |
| :--- | :--- | :--- | :--- | :--- |
| Signet funding & Session 4 | `LIVE_TESTNET` (`tachi-signet-1`) | `59d5be6` | Session 3 closed (`911ea969...`, +40,000), single 60,000 mint (`b17aa44a...`), Session 4 opened (`bee3fa97...`, `60000`, `expiresAt: 1796618228`) | [D-P2-013](../../../DECISIONS_P2.md#d-p2-013--m4-session-closeout-single-60000-mint-and-fresh-bounded-session-4) |
| Schema (`build`, `count`, `D-P1-009`) | `LOCAL_PASS` (TS Ajv + Python `jsonschema`) | `6a497a6` / `456c227` | Additive `build`/`count` branches + `imageSha256: null` + empty-PDU `ADV_PAYLOAD_MALFORMED` rule pass `bench-record.test.ts`, `verify.py` on M4 local outputs, and 18 prior P1 hardware records | [bench-v1.schema.json](../../../schema/bench-v1.schema.json) |
| Server `/builds`, `/runs`, `buyer-mcp`, `simulate-cap` | `LOCAL_PASS` (Node) | `456c227` | `tsc --noEmit` + `65 / 65` tests pass (`bench-runner`, `bench-jobs`, `lab-service`, `lab-worker`, `buyer`, `buyer-mcp` over actual stdio) | [server/src/lab-service.ts](../../../server/src/lab-service.ts), [server/src/buyer-mcp.ts](../../../server/src/buyer-mcp.ts) |
| Real-client Anvil E2E (`M2`, `M3`, `M4`) | `LOCAL_PASS` (Anvil EVM only) | `456c227` | `test:anvil` passes all 3 harnesses; `anvil-m4-check.ts` verifies stdio MCP FAIL+PASS (+40,000 lab), exact `RunCapExceeded()` (`0xcd270357`) simulation, 2 executions, and +20,000 close | [server/src/anvil-m4-check.ts](../../../server/src/anvil-m4-check.ts) |
| Contracts (`TestUSD`, `SessionGuard`) | `LOCAL_PASS` (Foundry) | `456c227` | `forge fmt --check`, `forge lint` (0 errors), `forge test --fuzz-runs 512` (`26 / 26` pass) | [SessionGuard.sol](../../../contracts/src/SessionGuard.sol) |
| Joined live MCP repair + 3rd cap attempt | **Pending** (`LIVE_TESTNET + LIVE_HARDWARE`) | — | Run sheet published; awaiting P1 online (`bench402.kronzter.dev`) and schema signoff | [M4 Run Sheet](../../../docs/handover/2026-12-06-p2-to-p1-m4-run-sheet.md) |

---

## Live Signet Funding & Baseline (`LIVE_TESTNET`, `2026-12-06T04:33Z`–`04:39Z`)

- **Guard / Token (`tachi-signet-1`, chain `1413695561`):**
  - `TestUSD`: `0x1a5bb9e9a5bbafc2798252174244488252ec132e`
  - `SessionGuard`: `0xef65be3595288ea84e261c83da91c860bc411094`
  - `buyer`: `0x791DaC27B928c6e5d44aED88e1e47521A16F1eB4`, `lab`: `0x588311914d94e9dbef6e4d63961899ac8804dd37`
- **Pre-write check (`height: 2100246`, `blockTime: 1796531308`):**
  - Zero open signer journals across `server/.buyer-operations/` and `server/.operations/`.
  - Spendable sats: `buyer: 299266`, `lab: 198539`.
  - Session 3 expired (`expiresAt: 1796512105`, `available: 40000`, `runCount: 1`, `liveReservations: 0`); `buyerBalance: 0`, `labBalance: 20000` (M3 fee), `guardBalance: 40000`.
- **Transactions:**
  1. **Close Session 3:** `npm --prefix server run buyer -- close-session --name bench402.eth --session 3` → tx [`911ea969acb734dca35f336649329183067c36e71aaff183768653c758c4ecdd`](https://signet.tachibtcscan.com/tx/911ea969acb734dca35f336649329183067c36e71aaff183768653c758c4ecdd), `returnedAmount: 40000`. Post-close balances: `buyer: 40000`, `lab: 20000`, `guard: 0`.
  2. **Single Lab-Only Mint (separate from M4 revenue):** `npm run signet:mint -- 0x1a5bb9e9a5bbafc2798252174244488252ec132e 0x791DaC27B928c6e5d44aED88e1e47521A16F1eB4` → tx [`b17aa44ab89b1286abb320a34543b9989b588ac042052fbd2ca9423c31c962a5`](https://signet.tachibtcscan.com/tx/b17aa44ab89b1286abb320a34543b9989b588ac042052fbd2ca9423c31c962a5) (height `2100314`, `before: 40000`, `amount: 60000`, `after: 100000`).
  3. **Open Bounded Session 4:** `npm --prefix server run buyer -- open-session --name bench402.eth --ttl 86400 --allow-offline` → tx [`bee3fa978642f3c5881ac4ea49492a8eb0008c688b4a14485697e9b1823b5173`](https://signet.tachibtcscan.com/tx/bee3fa978642f3c5881ac4ea49492a8eb0008c688b4a14485697e9b1823b5173), `sessionId: 4`, `budget: 60000`, `expiresAt: 1796618228`.
- **Verified post-open baseline (height `2100374`, `blockTime: 1796531962`):**
  - `buyer: 40000` (outside session), `lab: 20000` (M3 fee preserved), `guard: 60000` (Session 4), `allowance: 0`.
  - `Session 4`: `available: 60000`, `runCount: 0`, `liveReservations: 0`, `closed: false`.

---

## Wallet-Free Reproduction Commands (`LOCAL_PASS`, `2026-12-06T05:10Z`–`05:13Z`)

```bash
# 1. Server typecheck and unit/integration suite (cwd: /home/arnav/bench402/server)
npm run check && npm test
# Observed: 65 passed, 0 failed, 0 skipped

# 2. Real-client Anvil E2E (M2 + M3 + M4 stdio MCP & cap simulation) (cwd: /home/arnav/bench402/server)
npm run test:anvil
# Observed: anvil-check.ts, anvil-m3-check.ts, anvil-m4-check.ts all PASS

# 3. Foundry formatting, lint, and fuzz tests (cwd: /home/arnav/bench402/contracts)
forge fmt --check && forge lint && forge test --fuzz-runs 512
# Observed: 26 passed, 0 failed, 0 skipped (512 fuzz runs)

# 4. Dual-language schema verification on P1 M4 build/count outputs and pair (cwd: /home/arnav/bench402)
python3 firmware/runner/verify.py evidence/p1/4/local/build-led-empty-diff.json evidence/p1/4/local/build-repair-led.json evidence/p1/4/local/build-reject-cmake.json evidence/p1/4/local/count-led.json
python3 firmware/runner/verify.py --pair evidence/p1/4/local/p1-m4-example-02/result.json evidence/p1/4/local/p1-m4-repair-04/result.json
python3 -m unittest discover -s firmware/runner -p "test_adv.py" -v
# Observed: RESULT: OK across all build/count/pair checks; 24/24 test_adv.py pass
```

- **Limitations:** Local server tests and `anvil-m4-check.ts` use mock `bench.py` build/run producers and local Anvil EVM rather than P1's live ESP32-S3 hardware or `tachi-signet-1` `evmCall` (`bench402.kronzter.dev/health` was HTTP 530 during this session).

---

## AI Assistance & Human Verification

- **AI assistance (`AGENTS.md` rule 7):** Antigravity agent executed the M4 local plan (`feat/p2-milestone-4`), implemented schema `build`/`count`/`D-P1-009` updates, authenticated `/builds` admission, built-image `POST /runs` + worker verification, shared buyer CLI + stdio MCP (`buyer-mcp.ts`), `simulationOnly` 3rd-attempt cap check, Anvil M4 E2E (`anvil-m4-check.ts`), `D-P2-013`/`D-P2-014`, and the M4 operator run sheet.
- **Human verification:**
  - `LIVE_TESTNET` Session 3 close, 60,000 mint, and Session 4 open executed and verified via Signet RPC reads in this session; independent human inspection by `arnav` and joined physical bench rehearsal with `harsh` (`@kronzter`) remain pending.
