# Bench402 developer workflow

[Project overview](../README.md) · [Whitepaper](../whitepaper.md)

Engineering guidance retained from the original README. Release checkboxes below record work to verify against the latest evidence index. Individual evidence entries carry their own date and environment.

Run the commands in this document from the repository root unless a command explicitly changes directory. The public project documentation starts in the [README](../README.md) and [project writeups](project/protocol.md).

A coding agent hires a physical ESP32 bench by ENS name, buys a BLE test on Tachi Signet, and fixes firmware using an independent radio capture. Follow the [milestone tracker](../TRACKER.md) for build order, acceptance checks, scope cuts and rehearsal.

Live 1B discovery & Signet proofs (`LIVE_TESTNET`): [1B summary](../evidence/p2/1b/README.md), [Sepolia ENSv2 `bench402.eth`](../evidence/p2/1b/sepolia/README.md), [Tachi Signet `TestUSD`](../evidence/p2/1b/signet/README.md), and [operator runbook](../docs/handover/2026-12-05-p2-1b-provisioning.md).

Live public demo & M5 proofs (`LIVE_HARDWARE + LIVE_TESTNET`):
- **Public console:** https://silica.kronzter.dev (`/`, `/simulator`, `/live`, `/docs`, `/agent-guide.txt`)
- **Public MCP endpoint:** https://judge.kronzter.dev/mcp (bench health: https://bench402.kronzter.dev/health)
- **Public challenge repo:** https://github.com/kronzter/bench402-challenge at `d80ec33277609361135def85cb99f47a782b6e06`
- **M5 evidence & failure drills:** [M5 evidence index](../evidence/p2/5/README.md) (Session 7 paid FAIL->PASS MCP replay, Drill 1 post-reserve `INFRA_ERROR` refund, Drill 2 `claimTimeout`, `SessionGuard` Anvil/Foundry suite) and [P2→P1 M5 handover](../docs/handover/2026-12-06-p2-to-p1-after-m5.md).

![The bench402 bench: two ESP32-S3 DevKitC-1 boards on the bench host](../docs/images/boards.jpg)

The physical bench (`bench402-01`). It has two ESP32-S3 DevKitC-1 boards:
- **Board A**, the device under test on COM8, is flashed with the buyer's firmware.
- **Board B**, the scanner on COM9, independently captures Board A's BLE advertising. Its LED turns blue during each scan window.

## Build the smallest inspectable integration

| Task | Recommended implementation | Reason |
|---|---|---|
| Board control and classification | ESP-IDF firmware and direct serial access in the private bench runner. Run the hardware job from a repeatable command first. | The same captured packet and recipe should yield the same finding independent of a model. |
| ENS and Tachi calls | Direct, version-pinned TypeScript clients. Use current ENSv2 deployment references and the Tachi SDK to resolve, reserve, check status and settle. Put secrets in the appropriate buyer or lab process. Share ABI and deployment configuration across clients. | You can reproduce the exact read, transaction and failure path in a test or from the CLI. |
| Buyer agent interface | A thin MCP wrapper calling the same functions as the CLI. Start with resolve_lab, precheck_firmware and run_on_hardware. The last tool returns the structured receipt and finding or a resumable run ID. Keep payment policy inside the toolkit and contract. | The coding agent gets observations it can act on. One implementation underlies both the agent demo and debugging. |
| Sponsor tooling and skills | Use ENS machine-readable docs or Tachi’s hosted MCP for development lookups and diagnostic reads when helpful. Use deterministic scripts for deploy, preflight and rehearsal. A custom skill can document a proven, repeated procedure later. | The prize evidence is live discovery and a paid physical job. Tool installation alone supplies neither. |
| Lab transport and UI | Serve real HTTP 402 quotes and a status endpoint from the lab. Advertise the matching transport in ENS. Only publish an MCP endpoint record if that URL serves MCP. The browser polls the same run ID and never signs on behalf of the lab. | One console can explain both the hardware finding and what the buyer paid for. |

For SDK behavior check the installed version and primary docs before coding. Treat the custom escrow-reserve scheme as a bench402 HTTP 402 protocol. Claim standard x402 interoperability only after an independent compatible client completes a test. [ENS AI documentation](https://docs.ens.domains/building-with-ai/) · [ENSv2 overview](https://docs.ens.domains/ensv2/overview) · [Tachi EVM guide](https://docs.tachibtc.com/evm/).

## Show your work as you go

After each working milestone, commit the implementation and its smallest reproducible check together. Save the actual command, commit SHA, environment, observed result and any limitation. Keep short, sanitized evidence in the repo and link transaction hashes to the explorer. Record each departure from the plan in [DECISIONS_P1.md](../DECISIONS_P1.md) or [DECISIONS_P2.md](../DECISIONS_P2.md) with the change. Record human verification of each hardware and on-chain claim. Show which actions the buyer agent took during the demo.

| Claim | Evidence to publish after it exists |
|---|---|
| ENSv2 found the lab | Public live URL, exact registered name and network, resolver output, timestamp, resolved endpoint used by the buyer, and source permalink to the resolution call. Show the buyer declining a quote with a mismatched payee. |
| Tachi sold a hardware test | Signet contract address and deployment link, 402 quote, reserve and settle links, run ID, token amount, and source permalink to the payment and verification calls. Link a real failed receipt if captured. |
| The agent used real evidence | UART and independent BLE capture from each run, firmware hashes, finding, agent tool-call sequence and repair diff. Show payment status separately from test outcome. |
| The system handled failure | Record one duplicate request and one instrument failure, showing bench count, original run ID and refund state. Distinguish a chain-confirmed refund from one still pending. |
| Which work the team did | Short chronological commit history, partner-specific developer feedback and limitations. Record the actual error and workaround when an integration costs time. |

## Release checklist

- [ ] Run the public demo in a fresh browser outside the lab network. Use one-click fixtures, bounded testnet sessions and a busy response for a second concurrent visitor. Test the actual link that will be submitted.
- [ ] Put the live URL, recording and proof from one complete run at the top of this README when they exist. Include exact setup and rehearsal commands verified from a clean checkout. Inspect all links and remove placeholder claims.
- [ ] Use one clear action per console state. Place physical evidence next to the UART log, chain state next to the quote, and partner source links next to the relevant action. Check mobile width and browser errors.
- [ ] Re-run the paid pair after the final functional edit. Record commit, test counts and environments. Check that receipts and screenshots contain no keys or tokens used for access.
- [ ] Submit a working live ENS demo and a Tachi Signet contract with an end-to-end run. Record a 2–4 minute video and describe each partner integration and developer experience separately. Keep the bench reachable for asynchronous judging.

[Official prize requirements](https://ethglobal.com/events/agenticmarkets/prizes) · [Event submission guidance](https://ethglobal.com/events/agenticmarkets/info/details)


## Local website and own-agent MCP

```bash
npm --prefix site ci
npm --prefix site run dev -- --host 127.0.0.1 --port 5173
```

Open http://127.0.0.1:5173. Home, Simulator and Docs need no credentials. Live uses the judge's own coding agent; no hosted Gemini runner or API key is required. Put public `VITE_JUDGE_SERVICE_URL=http://127.0.0.1:4030` and `VITE_CHALLENGE_REPO_URL=https://github.com/kronzter/bench402-challenge` in `site/.env.local`, then restart Vite. `/docs` contains connection commands and the full buyer prompt; `/agent-guide.txt` publishes the same instructions and exact MCP schemas.

To discover the public judge MCP endpoint by ENS name on Sepolia (reading `agent-endpoint[mcp]` with no hardcoded fallback URL, while leaving `agent-endpoint[http]` discovery on `ens:resolve` unchanged), or verify the guard's recorded `RunSettled` outcome and evidence hash for historical Session 7 Run 4 ([M5 replay](../evidence/p2/5/README.md)) once `hil.receipt` and `agent-endpoint[mcp]` are published per the [ENS integrations runbook](../docs/handover/2026-12-06-ens-integrations-runbook.md):

```bash
npm --prefix server run ens:connect -- bench402.eth
npm --prefix server run ens:verify-receipt -- r-0004.bench402.eth   # or parent fallback bench402.eth
```

Start the persistent MCP/observer backend from another terminal, with existing operator configuration:

```bash
cd server
npm ci
node --env-file=../.env --import tsx src/judge-cli.ts
```

Required backend configuration: `BUYER_SIGNER_FILE`, `BUYER_EVM_ADDRESS`, `LAB_NAME=bench402.eth`, working Sepolia RPC for ENS discovery, deployed guard/token/payee policy and `BENCH402_BUILD_AUTH_TOKEN` matching the remote bench host. Keys stay in restricted files outside the repository. Sponsor funding and test sats are required for physical runs; the lab host/build service and settlement worker must be online. Configure `JUDGE_ALLOWED_ORIGIN` to the frontend origin and `JUDGE_MAX_SPONSORED_SESSIONS` to the event allowance. See [.env.example](../.env.example) and [redesign verification](../evidence/p2/5/redesign.md).

## Public documentation verification · December 6, 2026

Environment is local documentation validation and replay of archived hardware records. Codex wrote the public documentation and performed the checks below. Human editorial acceptance remains pending.

| Check | Observed result |
| --- | --- |
| Local Markdown link, anchor, JSON-snippet and code-fence validation | 106 local links and anchors resolved across the seven public/developer documents; JSON setup snippets parsed |
| `mmdc -i <extracted-diagram>.mmd -o <temporary-output>.svg -q` for each diagram | All six Mermaid diagrams rendered successfully |
| `python3 firmware/runner/verify.py --pair` with the two Session 7 job result paths | Both records schema-valid, 43 baseline and 44 repaired primary packets re-decoded, same test conditions and distinct images confirmed, `RESULT: OK` |
| Session 7 receipt inspection | Simulation-only cap refusal at two reservations and 20,000 remaining units; close returned 20,000 units |
| `git diff --check` | Passed |

The current README contains the local test commands. Recorded live results keep their original capture dates and environments in the evidence indexes.

## Tachi qualification documentation audit · December 6, 2026

Scope: the four requirements in the [official Tachi prize brief](https://ethglobal.com/events/agenticmarkets/prizes#tachi). Codex compared the README and Tachi writeup with the brief, pinned SDK `0.3.0`, `SessionGuard.sol`, buyer session/approval code, signer journaling and archived deployment/payment evidence. This was a documentation review and local evidence check; it did not execute hardware or submit transactions.

Changes: explicit README autonomy/onchain/offchain/synthetic-data disclosure; direct Signet deployment addresses and transaction links; custody, spending, trusted-service and limitation notes; and a matching partner checklist with recording instructions. The public GitHub repository was accessible during review. No public full-flow video URL was found in the reviewed documentation, so both checklists leave that requirement open.

| Command / check | Observed result |
| --- | --- |
| `python3 /tmp/bench402-tachi-doc-check.py` (temporary documentation validator) | 66 local links/anchors resolved across README, Tachi writeup and this workflow; code fences balanced and JSON setup snippet parsed. Both documented deployment addresses/hashes matched committed successful archived proofs. Session 7 reserve/settlement links matched successful archived receipts and opposite FAIL/PASS outcomes. |
| `git diff --check` | Passed after the documentation edits. |
| Official brief and public GitHub page via web lookup | Brief's four requirements confirmed; repository reported public. |
| Fresh explorer receipt lookup via web tool | Explorer pages were inaccessible to the tool; live receipt status was not independently rechecked in this audit. |

AI assistance: Codex reviewed and edited the documentation and ran local validation. Human acceptance, a published full-flow demo recording, and commit/push of these edits remain pending. Existing hardware and testnet evidence retains its original provenance; this audit adds no new live-run claim.
