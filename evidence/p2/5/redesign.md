# Own-agent console redesign verification

Date: 2026-12-06. Environment: `LOCAL_PASS` (browser simulation, mocked server integration tests and real local HTTP listeners). Implementation commit: `6f5a815`. Decision: D-P2-016.

## Delivered behavior

- Home, Simulator, Live and Docs have refresh-safe direct URLs. Original CSS board illustrations, self-hosted licensed typography, warm white/black/orange styling, keyboard controls and reduced-motion rendering.
- The browser-local experiment measures missing-name FAIL and repaired-name PASS, pays both simulated measurements, and demonstrates a two-run cap. It calls no backend, model, wallet or chain.
- Live connects the judge's own MCP client to the pinned firmware challenge and observes only the supplied opaque visitor session. The hosted Gemini runner, model SDK and start route are removed.
- MCP definitions are shared with Docs and the build-generated `/agent-guide.txt`. Session inspection, timeout claim, close and cap simulation are additive public tools. Agent instructions include source constraints, setup, pending recovery and truthful offline handling.
- Public MCP persists job identity before requesting a purchase, reuses it across failed calls/restarts and rejects substituted build digests. Session-open transaction IDs use persisted terms; restart recovers committed opens and sponsorship accounting counts allocation intents once. Uncertain writes still fail closed for operator reconciliation.
- Observer refreshes existing journals and chain state without buying again, keeps cached radio evidence while HTTP is offline and separates measurement from payment. Timeout claims require the run's on-chain session to match the visitor. A single paid FAIL is not a completed repair loop.

## Commands and observations

| Command | Observed result |
| --- | --- |
| `npm --prefix server run check` | Exit 0 after final implementation edits |
| `npm --prefix server test` | 75 tests passed, 0 failed; includes fixture CLI, buyer, controlled build, worker, public MCP, operation journal and observer integration tests |
| `cd server && node --import tsx --test test/judge-service.test.ts test/public-mcp.test.ts` | Final targeted run: 7 passed, 0 failed; verifies session isolation, timeout ownership, exhausted-sponsor inspection, opening recovery, offline payment refresh, persisted job identity and MCP reconnect |
| `npm --prefix site test` | 7 files, 22 tests passed; no stderr errors in final run |
| `npm --prefix site run build` | Exit 0; emits `dist/agent-guide.txt`, HTML, local fonts, 27.18 kB CSS and 312.69 kB JS (89.07 kB gzip) |
| `npm --prefix site run lint` | Exit 0 |
| `npm --prefix site run test:e2e` | 2 passed: FAIL/repair/PASS/cap, no external requests for static experiences, plaintext guide, direct Docs reload, all four pages at 390px, reduced motion and offline Live setup |
| `git diff --check` | Exit 0 |
| Configured-secret scan of changed files and `site/dist/` | PASS: configured nonempty API/auth/RPC secrets absent; signer contents were not read for this scan |
| `npm --prefix site run dev -- --host 127.0.0.1 --port 5173 --strictPort` | Vite ready at `http://127.0.0.1:5173/` |
| `cd server && node --env-file=../.env --import tsx src/judge-cli.ts` | MCP/observer service listening at `http://127.0.0.1:4030`, MCP `/mcp`; no Gemini key needed |
| Chromium read-only local requests | Website and `/agent-guide.txt` HTTP 200. `/api/availability` reports `Offline`, reason `Lab /health returned HTTP 530`, 3 sponsored allocations remaining |

Initial server tests inside the restricted sandbox hit process/socket restrictions and Node v25 native callback assertions. The suite passed outside that sandbox. Browser tests likewise used approved Chromium/local listener access. Installed versions remain React 19.3.1, Vite 6.4.6, Vitest 3.2.7, Playwright 1.65.2, TypeScript 5.9.3; the Tachi SDK remains 0.3.0. No payment or hardware job was submitted by this verification.

## Visual evidence and remaining gates

- [Desktop Home](redesign/home.png)
- [Mobile Home (390px)](redesign/home-mobile.png)
- [Interactive simulator](redesign/simulator.png)
- [Docs](redesign/docs.png)

Screenshots were taken from the actual local application in Chromium, with reduced motion for stable capture. Codex inspected desktop and mobile screenshots. Human visual approval and five-second comprehension testing are pending.

The bench host/tunnel currently returns HTTP 530. Live physical FAIL/PASS, settlement/refund/timeout drills, external judge-client rehearsal, Foundry checks, deployment and recording are not established by these local results. The operator must restore the lab/build host, configure the matching build-admission token and run the settlement worker before a physical rehearsal. Keys remain outside the browser and repository. Sponsor funding and test sats remain required.

AI assistance: Codex implemented the redesign, original HTML/CSS illustrations, MCP changes, documentation and regression tests; ran local automated checks and captured/reviewed screenshots. Human verification of hardware, chain behavior and final design acceptance is pending.
