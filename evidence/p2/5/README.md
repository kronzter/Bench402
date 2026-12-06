# P2 Milestone 5 Evidence Index

**Current redesign:** [Own-agent four-page console verification](redesign.md) supersedes the hosted Gemini workflow described in the original delivery record below. No Gemini API key is required.

**Original M5 status:** `LOCAL_PASS` (static `site/` production build, Draft 2020-12 schema + provenance boundary, BLE simulator codec, Playwright offline/390px/reduced-motion production smoke tests, P2 judge service, isolated visitor mandates, `@google/genai` browser agent loop, and Streamable HTTP MCP transport).
**Pending live gates (require operator `.env` credentials, Vercel/judge hosting, and P1 bench host online):**
- Fresh external-browser rehearsal from a second network (desktop + 390px + 5-second hero comprehension + <60s simulator timing).
- Live joined browser-agent session + external coding-agent client session (Claude Code / Gemini CLI / Codex) against `bench402.eth` and `tachi-signet-1`.
- Committed `20,000` + `20,000` settlements, `RunCapExceeded()` (`0xcd270357`) 3rd-attempt simulation with P1 `count` = 2, separate refund and timeout drills, and 2–4 minute demo recording.
- `contracts/` Foundry checks (`forge` / `anvil` were not present on `PATH` in this workspace environment; see limitations below).

---

## Scope, Tool Versions & Security Hygiene

- **Tool versions (verified `2026-12-06`):**
  - `node`: `v25.2.1`, `npm`: `11.7.0`
  - `site/`: `vite` `6.4.6`, `react` `19.3.1`, `typescript` `5.9.3`, `vitest` `3.2.7`, `@playwright/test` `1.65.2`, `ajv` `8.20.0`
  - `server/`: `@google/genai` `3.7.0`, `@tachibtc/tachi-sdk-ts` `0.3.0`, `viem` `2.58.10`, `ajv` `8.20.0`
- **Security hygiene:** Zero private keys, signer files, `.env` values, `GEMINI_API_KEY`, `BENCH402_BUILD_AUTH_TOKEN`, `BENCH402_WORKER_AUTH_TOKEN`, or `SEPOLIA_RPC_URL` tokens appear in `site/src/data/publicData.ts`, `site/dist/`, or any tracked artifact.

---

## Verified Local Checks (`2026-12-06`, cwd `/home/arnav/bench402`, baseline `0249bc8`)

| Check | Environment | Command | Observed Result |
| :--- | :--- | :--- | :--- |
| Public data generation & schema boundary | `LOCAL_PASS` | `npm --prefix site run generate:data` | Generated `site/src/data/publicData.ts` with 7 schema-valid (Draft 2020-12) & provenance-verified observations (`paidReplayComplete: false`) |
| Site typecheck & lint | `LOCAL_PASS` | `npm --prefix site run typecheck && npm --prefix site run lint` | `tsc -b --noEmit` & `eslint .` exited 0 (0 errors) |
| Site unit & component tests | `LOCAL_PASS` | `npm --prefix site test` | `8` test files, `30` tests passed (`provenance` incl. `validateJoinedPaidReplay`, `agentGuide`, `publicData`, `bleAdv`, `SimulatorPanel`, `RecordedRunPanel`, `LiveBenchPanel`, `App`) |
| Site production build | `LOCAL_PASS` | `npm --prefix site run build` | Built `site/dist/` (`dist/agent-guide.txt` `4.89 kB` matching `shared/mcp-tools.ts`, `312.69 kB` JS gzip `89.07 kB`) |
| Site production E2E (Playwright) | `LOCAL_PASS` | `npm --prefix site run test:e2e` | `2/2` Playwright tests passed against `vite preview` (`127.0.0.1:4173`): offline experiment flow, `/docs` & `/agent-guide.txt`, 390px no overflow, reduced motion, offline Live MCP setup |
| Server typecheck & unit/integration suite | `LOCAL_PASS` | `npm --prefix server run check && npm --prefix server test` | `tsc --noEmit` clean; `78` tests passed, `0` failed (incl. `judge-service`, `createSignetGasReadyCheck`, `createCachedRunnerHealthProbe`, `win32` `mock-bench.sh` wrapper, `buildChildEnv`, `public-mcp`, `bench-replay`, `buyer`) |
| P1 M3 & M4 schema/pair replay | `LOCAL_PASS` | `python3 firmware/runner/verify.py ...` | `RESULT: OK` across M3 (`p2-m3-live-fail-01`, `p2-m3-live-refund-01`, `p2-m3-live-refund-03`) and M4 (`build-*`, `count-led.json`, `--pair` `p1-m4-example-02` + `p1-m4-repair-04`), pinned `8354774b` |
| Foundry / Anvil checks (bench host) | `LOCAL_PASS` (Anvil only / local, `3f4f0a0`) | `forge fmt --check` (LF export) `&& forge lint && forge test --fuzz-runs 512`, `npm --prefix server run test:anvil` | Ran on P1's Windows bench host (`9ec3dcc`, `forge`/`anvil` `1.7.1`, Solc `0.8.30`): `forge fmt` LF export exit 0, `forge lint` exit 0, `26/26` `forge test --fuzz-runs 512` pass, and all 3 `test:anvil` scripts pass ([P1 M5 evidence](../../p1/5/README.md)) |

---

## Live Discovery & Signet Funding Provisioning (`2026-12-06`, `LIVE_TESTNET`)

- **Sepolia ENS (`npm --prefix server run ens:resolve -- bench402.eth`):** Resolved to `https://bench402.kronzter.dev/health` (HTTP `200`, `hardwareDispatchAvailable: true`), `token: 0x1a5bb9e9a5bbafc2798252174244488252ec132e`, `guard: 0xef65be3595288ea84e261c83da91c860bc411094`, `receivingAddress: 0x588311914d94e9dbef6e4d63961899ac8804dd37`.
- **Vercel public site (`https://silica.kronzter.dev`):** `/`, `/simulator`, `/live`, `/docs`, and `/agent-guide.txt` all return HTTP `200` (`VITE_JUDGE_SERVICE_URL` pending P1 `judge-cli.ts` tunnel).
- **Lab `/builds` probe (`POST https://bench402.kronzter.dev/builds`):** Returned HTTP `503` (`"Authenticated build admission is not configured on this server"`), confirming `BENCH402_BUILD_AUTH_TOKEN` is still required on P1's Windows host.
- **Signet gas & M5 TestUSD provisioning (`tachi-signet-1`, height `2104295`, separate from earned lab revenue):**
  - Preflight spendable gas: `buyer` `299,078` sats (`2` VTXOs), `lab` `198,364` sats (`2` VTXOs).
  - Session 4 (`guardBalance: 60000`, `available: 60000`, `runCount: 0`, `liveReservations: 0`, `closed: false`, `expiresAt: 1796618228`).
  - Four `signet:mint` transactions (`60,000` each, `240,000` total) to `buyer` (`0x791dac27b928c6e5d44aed88e1e47521a16f1eb4`):
    1. [`abe2e4cc77790d6558bf3eb74e273356096f43640a9290a4db2d41eb0211da22`](https://signet.tachibtcscan.com/tx/abe2e4cc77790d6558bf3eb74e273356096f43640a9290a4db2d41eb0211da22) (height `2104279`, `40000` → `100000`, `fee_sats: 35`)
    2. [`7626d2431a57694ab68be76df94b72f0c3b0f9095c0502f54efb282f2fae79b6`](https://signet.tachibtcscan.com/tx/7626d2431a57694ab68be76df94b72f0c3b0f9095c0502f54efb282f2fae79b6) (height `2104286`, `100000` → `160000`, `fee_sats: 35`)
    3. [`9f74858693ca986e775adda61de41d294b937c7c7eae97db01d5f3f01f52a6d3`](https://signet.tachibtcscan.com/tx/9f74858693ca986e775adda61de41d294b937c7c7eae97db01d5f3f01f52a6d3) (height `2104288`, `160000` → `220000`, `fee_sats: 35`)
    4. [`724242a299be3ec8fb4f481f51f0f654036448a2994f91eed8fc2cdff5cb4eed`](https://signet.tachibtcscan.com/tx/724242a299be3ec8fb4f481f51f0f654036448a2994f91eed8fc2cdff5cb4eed) (height `2104290`, `220000` → `280000`, `fee_sats: 35`)
  - Post-mint balances: `buyer` `280,000` (unescrowed, covers `JUDGE_MAX_SPONSORED_SESSIONS=3` + failure drills), `lab` `20,000` (M3 revenue untouched), `guard` `60,000` (Session 4), `0` unresolved signer operations.

---

## Live Joined External-MCP Rehearsal (`Session 7`, `2026-12-06`, `LIVE_HARDWARE + LIVE_TESTNET`)

- **UTC window start:** `2026-12-06T11:14:55Z` (`56f2e07` on Windows bench host)
- **Challenge checkout:** `https://github.com/kronzter/bench402-challenge` at `d80ec33277609361135def85cb99f47a782b6e06` (matches pinned lab base `8354774b399a10b85958f195bffe9b5774083665`)
- **Public endpoints exercised:** `https://silica.kronzter.dev/agent-guide.txt`, `https://judge.kronzter.dev/mcp` (visitor `b50d39e84cce73c38d468a9cd61e7f74`, Signet `Session 7`, observer `https://silica.kronzter.dev/live?session=b50d39e84cce73c38d468a9cd61e7f74`)
- **Run 1 — Baseline `FAIL` (`Run 4`, `p2-mcp-985b1ff3-e63a-44cc-9b54-2e48a45aa615`):**
  - Build: `build-8354774b399a-e3b0c44298fc1c14`, admitted & flashed SHA-256 `efe4178d08c1459e910fd209a5027cbbf82befe15adbaaa81128114d9f05a87a`
  - Measurement: UART `name=LabSensor` + `advertising started`; Board B primary RF `020106` (`ADV_NAME_MISSING`)
  - Reserve: [`3d362dc80700e6fe39f58535ffe3bba8b3fd576776d3ffe4d4eb780fb6f74798`](https://signet.tachibtcscan.com/tx/3d362dc80700e6fe39f58535ffe3bba8b3fd576776d3ffe4d4eb780fb6f74798)
  - Settle (`FAIL`): [`340afb56d24e3407bfb8e6eba6951e4bb327111486ac77b2bcc343da6bb5d891`](https://signet.tachibtcscan.com/tx/340afb56d24e3407bfb8e6eba6951e4bb327111486ac77b2bcc343da6bb5d891) · frozen `evidenceHash`: `0x8ed0fc0561c181b12e26232c94422174692ea6074703c5bec3a85b33e0bdc55f` (recomputation verified) · [session-7-paid-fail.json](session-7-paid-fail.json)
- **Run 2 — Agent Repair `PASS` (`Run 5`, `p2-mcp-2003689d-ef4d-466f-b544-18a16917252d`):**
  - Agent diff: [session-7-agent-repair.patch](session-7-agent-repair.patch) (`firmware/example/main/ble_adv.c` only, `diffSha256: 80c76d40c2e3765e5ff710513320b7b0ef2147ae895039571c2a9b07729adab9`)
  - Build: `build-8354774b399a-80c76d40c2e3765e`, admitted & flashed SHA-256 `991b556135de8eb8867412df21f722e46329780470a19ccf230d4e607f9ba3db` (distinct from baseline and P1 prepared repair)
  - Measurement: UART `name=LabSensor` + `advertising started`; Board B primary RF `0201060a094c616253656e736f72` (`ADV_NAME_MATCH`)
  - Reserve: [`153e8d3e2b1fff417f892ec2573665f140a75f98aae6f2c5ec3f14b553ecb5f6`](https://signet.tachibtcscan.com/tx/153e8d3e2b1fff417f892ec2573665f140a75f98aae6f2c5ec3f14b553ecb5f6)
  - Settle (`PASS`): [`7e0f164823a28958add9a88710110b0b1dc400bd9f7ad218bbac5b54de23c844`](https://signet.tachibtcscan.com/tx/7e0f164823a28958add9a88710110b0b1dc400bd9f7ad218bbac5b54de23c844) · frozen `evidenceHash`: `0x1cd6378c893ae0d701c2aebb88fd5aa23a5d216ba987a361d8a347b27898cf4c` (recomputation verified) · [session-7-paid-pass.json](session-7-paid-pass.json)
- **3rd-Attempt Cap Simulation & Session Close:**
  - `check_run_cap`: simulation-only (`simulationOnly: true`, zero broadcast) reverted `RunCapExceeded` (`0xcd270357`) at block height `2105166` with `20000` atomic `TestUSD` remaining · [session-7-cap-simulation.json](session-7-cap-simulation.json)
  - `close_session`: [`827faee280d4ce4f6bea9221031200e801ffbcf668a34f5bdfde0681d2074427`](https://signet.tachibtcscan.com/tx/827faee280d4ce4f6bea9221031200e801ffbcf668a34f5bdfde0681d2074427), `returnedAmount: 20000`, `closed: true` · [session-7-close.json](session-7-close.json)
  - Post-close Signet balances: `lab: 60,000` (`+40,000` earned on Runs 4–5), `buyer: 120,000` (`+20,000` returned), `guard: 180,000` (Sessions 4–6); lab `/health` `READY` (`Available`).
  - Unused `Session 4` closed via `buyer-cli close-session --name bench402.eth --session 4` ([`691dc7707c7ae20176ddd17487f670f2414183684dd693d011319faaf8e862c7`](https://signet.tachibtcscan.com/tx/691dc7707c7ae20176ddd17487f670f2414183684dd693d011319faaf8e862c7), `returnedAmount: 60000`, `closed: true`), followed by idle `Session 5` ([`a1c9601bac14efb0ad395a11e8c11976e6e66689b00589d60b9bd29ff48c218`](https://signet.tachibtcscan.com/tx/a1c9601bac14efb0ad395a11e8c11976e6e66689b00589d60b9bd29ff48c218), `returnedAmount: 60000`) and `Session 6` ([`21dfa848c11b9a25840e97cbbd217afa65c7906bdb441131e54bacb1407d8d`](https://signet.tachibtcscan.com/tx/21dfa848c11b9a25840e97cbbd217afa65c7906bdb441131e54bacb1407d8d), `returnedAmount: 60000`).
  - Verified post-close Signet state (height `2105335`): `buyer: 300,000` (`5` sessions of `60,000`), `lab: 60,000`, `guard: 0`; spendable gas: `buyer 298,392` sats (`2` VTXOs), `lab 198,262` sats (`2` VTXOs). P1 can set `JUDGE_MAX_SPONSORED_SESSIONS=8` on `judge-cli.ts` (`3` already used + `5` freshly funded).
- **Pending before flipping `paidReplayComplete: true`:** P1 host `bench.py count --since 2026-12-06T11:14:55Z` (`count = 2` matching both jobs/digests) and `verify.py --pair` on the host result files, plus the separate `INFRA_ERROR` refund drill, lease-timeout drill, Foundry run, and 2–4 min recording.

---

## Live Lease-Timeout Drill (`Session 8`, `Run 6`, `2026-12-06`, `LIVE_TESTNET`)

- **Purpose:** Prove a buyer reclaims escrowed funds after the `240 s` `leaseDeadline` when a reservation is abandoned, and is blocked before expiry and from closing with a live reservation. Zero hardware runs or `X-PAYMENT` retries occurred.
- **Session & Reservation (`Session 8`, `Run 6`, `p2-m5-timeout-ccee84f9-7c4d-41d9-b1e5-ea5b3ca3c2a4`):**
  - `openSession(8)`: [`48bb1773ec87edd663338e9ae73d2bec2b8e67da1064a2bf5954caabe442278c`](https://signet.tachibtcscan.com/tx/48bb1773ec87edd663338e9ae73d2bec2b8e67da1064a2bf5954caabe442278c) (`60,000` atomic `TestUSD`)
  - `reserve(6)`: [`5cc68cb74afcd434a2440a68fc2f252563f8368d5436bb0cc89ae43661b80a17`](https://signet.tachibtcscan.com/tx/5cc68cb74afcd434a2440a68fc2f252563f8368d5436bb0cc89ae43661b80a17) (`reserveChainTime: 1796557830`, `leaseDeadline: 1796558070`)
- **Pre-expiry & live-reservation refusals:**
  - `claimTimeout(6)` before deadline refused: `Lease not expired yet: chainTime=1796557836 < leaseDeadline=1796558070`
  - `closeSession(8)` while reserved refused: `Session 8 still has 1 live reservation(s)`
- **Post-expiry recovery (`latest_block_time: 1796558108 > 1796558070`):**
  - `claimTimeout(6)`: [`b7716c60781532ae12a1dbf5fcb4633fe7d26221884a0a682f2924ea125cb4c4`](https://signet.tachibtcscan.com/tx/b7716c60781532ae12a1dbf5fcb4633fe7d26221884a0a682f2924ea125cb4c4) (`RunTimedOut`, `finalStatus: 4`, `+20,000` returned directly to `buyer`, `runCount: 1` consumed)
  - `closeSession(8)`: [`aa20c7ce8de7f1f5e1fc7b3b8ef948752f54af710e677e925f66c2f6a2191926`](https://signet.tachibtcscan.com/tx/aa20c7ce8de7f1f5e1fc7b3b8ef948752f54af710e677e925f66c2f6a2191926) (`SessionClosedEvent`, `returnedAmount: 40000`, `closed: true`)
  - Post-close Signet balances: `buyer: 300,000`, `lab: 60,000`, `guard: 0` · [drill-2-timeout.json](drill-2-timeout.json)
- **Site replay published:** `paidReplayComplete: true` (`0b28025`) with Session 7 joined evidence and [P1 M4 count/pair checks](../../p1/4/README.md). Remaining M5 checks: post-reserve `INFRA_ERROR` refund drill, external MCP/mobile checks, 2–4 min video, and final README/tracker/handover closeout.

---

## AI Assistance & Human Verification

- **AI assistance (`AGENTS.md` rule 7):** Antigravity agent scaffolded `site/` (Vite/React/TS/Vitest/Playwright), implemented the schema-validated `publicData.ts` evidence boundary, BLE primary payload simulator, recorded run inspector, P2 judge service (`judge-service.ts`), challenge checkout isolation (`challenge-checkout.ts`), headless Gemini agent (`browser-agent.ts`), Streamable HTTP MCP (`public-mcp.ts`), Live Bench / BYOA panels, and verified local tests.
- **Human verification:** Pending external-browser, live Signet, live hardware, and Foundry verification by `arnav` (P2) and `harsh` / `@kronzter` (P1).

### Drill 1 — Post-reserve `INFRA_ERROR` refund & recovery (`LIVE_HARDWARE + LIVE_TESTNET`)

- **Artifact:** `evidence/p2/5/drill-1-refund.json`
- **Session / Run / Job:** `Session 9`, `Run 7`, `p2-m5-refund-3f92aee3-0569-45cb-9de6-24bfb20a3e71` (`buggy` approved `sha256: 517025618dc1329f5cef76d0f81ad21e9f6be087c8cf39beeace1585bb06d58c`)
- **Quote / Reserve (`buyer`):**
  - `openSession(9)`: `a33d4295f840590c1b50a4a993da9b6a61bd48934131faf97b8c78e8617b20df` (`60000`)
  - `reserve(7)`: `ecac416882d43230c5a236729fba395cdd569b9b7836e475b56c75271fa4e8f4` (`quoteHash: 0x5b287d8c5fea452e1b5c4fed5ca692b81ba245a4bb59784173080d28554c9224`, `leaseDeadline: 1796559125`)
- **Injected Fault (`Board B` unplugged post-reserve):**
  - `POST /runs` accepted `202 running`; bench run terminated `INFRA_ERROR / SCANNER_UNAVAILABLE` (`bridge 1E368FA5... found on no port`)
  - `GET https://bench402.kronzter.dev/health` observed `runnerStatus: "UNAVAILABLE"`, `availability: "Offline"` (`2026-12-06T12:12:24.872Z`)
- **On-Chain Refund & Close (`lab:worker` + `buyer`):**
  - `refund(7, reasonHash)` committed: `b9fcdfc588be063b8d55da208219c6bbd52405a7f9c768e036700e918ff87f2c` (`reasonHash: 0x8b87427ea8836d1fdb6f9a4ffd8b17494261e076d9ca66537833a54c0d2ced58`, `runStatus: 3` / `REFUNDED`)
  - Pre-close check: `buyer: 260000` (`+20000` direct refund), `lab: 60000`, `guard: 40000`, `Session 9.available: 40000`, `runCount: 1`, `liveReservations: 0`
  - `closeSession(9)` committed: `7d4fcc7215bea0cb31dd0e91d41db7cca1bb23c2779f0c4039962c16f6e211fe` (`returnedAmount: 40000`, `closed: true`)
  - Post-close Signet balances: `buyer: 300000`, `lab: 60000`, `guard: 0`
- **Recovery Verified:** After Board B reconnected, `GET https://bench402.kronzter.dev/health` returned `READY` (`Available`, `2026-12-06T12:13:05.859Z`) and `GET https://judge.kronzter.dev/api/availability` returned `Available` (`sponsorRemainingSessions: 3`).

### Live console & external MCP protocol checks (`LIVE_SERVICE`)

- **Public console Playwright check (`https://silica.kronzter.dev`):** verified at desktop `1440x900` and mobile `390x844` across `/`, `/simulator`, `/live`, and `/docs` (`0 px` horizontal overflow on all routes, `0` console errors, `0` page errors, `0` failed network requests).
- **Live `/live` Recorded Evidence check:** expanded `Inspect previous hardware measurements` -> verified `Complete single-session paid replay` pill and `9` observations led by `Session 7 Baseline FAIL (Run 4)` and `Session 7 Agent Repair PASS (Run 5)`.
- **Live `/simulator` interactive check:** ran baseline (`ADV_NAME_MISSING`) -> repaired (`ADV_NAME_MATCH`) -> third-purchase refusal (`RunCapExceeded · Two-run limit reached. No third payment or flash.`) in `7.07 s` (`7071 ms`).
- **Live `/agent-guide.txt` & `https://judge.kronzter.dev/mcp` check:** `/agent-guide.txt` returned `200 OK` (`5066` bytes); Streamable HTTP `initialize` (`200 OK`, `Mcp-Session-Id` issued, `bench402-public-mcp 1.0.0`) + `tools/list` (`200 OK`) returned all `8` tools (`resolve_lab`, `precheck_firmware`, `run_on_hardware`, `get_recorded_evidence`, `get_session`, `check_run_cap`, `claim_timeout`, `close_session`). External CLI flag parity checked with installed `claude mcp add --help` and `codex mcp add --help` (matching `/docs` setup).
