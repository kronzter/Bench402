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

## AI Assistance & Human Verification

- **AI assistance (`AGENTS.md` rule 7):** Antigravity agent scaffolded `site/` (Vite/React/TS/Vitest/Playwright), implemented the schema-validated `publicData.ts` evidence boundary, BLE primary payload simulator, recorded run inspector, P2 judge service (`judge-service.ts`), challenge checkout isolation (`challenge-checkout.ts`), headless Gemini agent (`browser-agent.ts`), Streamable HTTP MCP (`public-mcp.ts`), Live Bench / BYOA panels, and verified local tests.
- **Human verification:** Pending external-browser, live Signet, live hardware, and Foundry verification by `arnav` (P2) and `harsh` / `@kronzter` (P1).
