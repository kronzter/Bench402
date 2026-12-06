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
| Site unit & component tests | `LOCAL_PASS` | `npm --prefix site test` | `7` test files, `27` tests passed (`provenance` incl. `validateJoinedPaidReplay`, `publicData`, `bleAdv`, `SimulatorPanel`, `RecordedRunPanel`, `LiveBenchPanel`, `App`) |
| Site production build | `LOCAL_PASS` | `npm --prefix site run build` | Built `site/dist/` (`dist/agent-guide.txt` `4.89 kB` matching `shared/mcp-tools.ts`, `312.69 kB` JS gzip `89.07 kB`) |
| Site production E2E (Playwright) | `LOCAL_PASS` | `npm --prefix site run test:e2e` | `2/2` Playwright tests passed against `vite preview` (`127.0.0.1:4173`): offline experiment flow, `/docs` & `/agent-guide.txt`, 390px no overflow, reduced motion, offline Live MCP setup |
| Server typecheck & unit/integration suite | `LOCAL_PASS` | `npm --prefix server run check && npm --prefix server test` | `tsc --noEmit` clean; `76` tests passed, `0` failed (incl. `judge-service`, `createSignetGasReadyCheck` gas floor, `challenge-checkout`, `public-mcp`, `bench-replay`, `buyer`) |
| P1 M3 & M4 schema/pair replay | `LOCAL_PASS` | `python3 firmware/runner/verify.py ...` | `RESULT: OK` across M3 (`p2-m3-live-fail-01`, `p2-m3-live-refund-01`, `p2-m3-live-refund-03`) and M4 (`build-*`, `count-led.json`, `--pair` `p1-m4-example-02` + `p1-m4-repair-04`), pinned `8354774b` |
| Foundry / Anvil checks | `NOT_RUN` (tool absent) | `forge fmt --check && forge lint && forge test --fuzz-runs 512` / `npm --prefix server run test:anvil` | `forge` / `anvil` binaries not found on `PATH` in this execution environment; re-run on host with Foundry installed before live M5 signoff |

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

## AI Assistance & Human Verification

- **AI assistance (`AGENTS.md` rule 7):** Antigravity agent scaffolded `site/` (Vite/React/TS/Vitest/Playwright), implemented the schema-validated `publicData.ts` evidence boundary, BLE primary payload simulator, recorded run inspector, P2 judge service (`judge-service.ts`), challenge checkout isolation (`challenge-checkout.ts`), headless Gemini agent (`browser-agent.ts`), Streamable HTTP MCP (`public-mcp.ts`), Live Bench / BYOA panels, and verified local tests.
- **Human verification:** Pending external-browser, live Signet, live hardware, and Foundry verification by `arnav` (P2) and `harsh` / `@kronzter` (P1).
