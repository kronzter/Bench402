# Bench402

**A2A hardware testing for coding agents.**

A coding agent pays a lab agent to run firmware on real ESP32s, uses the measurement to fix a bug, and buys the same test again.

[Public console](https://silica.kronzter.dev) · [Connect your agent](https://silica.kronzter.dev/docs) · [Challenge repo](https://github.com/kronzter/bench402-challenge) · [Whitepaper](whitepaper.md)

## The problem

A coding agent can write firmware in the cloud, compile it, and pass its software tests. Then you ask, “Did the board actually transmit anything?” Someone has to find the hardware, flash the build, capture what happened, and send the results back. Every new edit can require another trip to the bench.

Bench402 lets the coding agent ask another agent to do that work. The buyer discovers `bench402.eth` through ENSv2 and pays for a physical measurement on Tachi Bitcoin Signet. Once the equipment is set up, the buyer can reproduce a bug, change the source, and verify its repair remotely.

The current service has one bench and one Bluetooth advertising recipe. It demonstrates a broader idea for agents that need work done on equipment outside their cloud environment.

## How it works

```mermaid
flowchart TB
    Buyer["Coding agent"] -->|"Resolve bench402.eth"| ENS["ENSv2 on Sepolia"]
    ENS -->|"Lab endpoint and payment profile"| Buyer
    Buyer -->|"Patch and test request over MCP"| Lab["Lab services"]
    Buyer -->|"Reserve TestUSD"| Guard["SessionGuard on Tachi Signet"]
    Guard -->|"Verified reservation"| Lab
    Lab -->|"Flash"| A["ESP32 A"]
    A -.->|"BLE advertisement"| B["ESP32 B scanner"]
    B -->|"Captured packet"| Lab
    Lab -->|"Measurement"| Buyer
    Lab -->|"Settle with evidence hash or refund"| Guard
```

The buyer is your coding agent. On the lab side, deterministic services admit builds, operate the boards, classify packets, and settle payments. The coding agent uses those observations to decide how to repair the firmware.

![The Bench402 bench with two ESP32-S3 boards](docs/images/boards.jpg)

**Board A** runs the buyer’s firmware. **Board B** independently captures its radio packets. Stable USB identities and A’s radio address keep the measurement attached to the same equipment across runs.

## See the paid repair

On December 6, 2026, Session 7 ran the complete loop on physical hardware and Tachi Signet. Board A printed `name=LabSensor` and `advertising started`. Board B captured flags only. The agent patched the advertising fields, submitted a new build, and repeated the same five-second test.

| | Baseline · Run 4 | Agent repair · Run 5 |
| --- | --- | --- |
| Primary packet | `020106` | `0201060a094c616253656e736f72` |
| Finding | `FAIL / ADV_NAME_MISSING` | `PASS / ADV_NAME_MATCH` |
| Flashed image SHA-256 prefix | `efe4178d08c1` | `991b556135de` |
| Payment | 0.02 TestUSD settled | 0.02 TestUSD settled |
| Settlement | [FAIL transaction](https://signet.tachibtcscan.com/tx/340afb56d24e3407bfb8e6eba6951e4bb327111486ac77b2bcc343da6bb5d891) | [PASS transaction](https://signet.tachibtcscan.com/tx/7e0f164823a28958add9a88710110b0b1dc400bd9f7ad218bbac5b54de23c844) |

The final nine bytes decode to `LabSensor`. The lab earned both fees because both runs delivered valid measurements. With 0.02 still in escrow, a third-reservation simulation returned `RunCapExceeded`. The host count remained at two, and [closing the session](https://signet.tachibtcscan.com/tx/827faee280d4ce4f6bea9221031200e801ffbcf668a34f5bdfde0681d2074427) returned the remaining funds.

[Agent patch](evidence/p2/5/session-7-agent-repair.patch) · [Hardware logs and pair verification](evidence/p1/4/README.md) · [Payments and separate refund/timeout drills](evidence/p2/5/README.md)

## Try it with your agent

Use Node.js 22+ and an MCP-capable coding agent. Clone the challenge checkout, which contains the buggy example used by the lab.

```bash
git clone https://github.com/kronzter/bench402-challenge hil402-challenge
cd hil402-challenge
git checkout d80ec33277609361135def85cb99f47a782b6e06
```

Connect to `https://judge.kronzter.dev/mcp` using Streamable HTTP. For Gemini CLI, merge this entry into `~/.gemini/settings.json`, start `gemini` in the challenge checkout, and confirm the connection with `/mcp`.

```json
{
  "mcpServers": {
    "bench402": {
      "httpUrl": "https://judge.kronzter.dev/mcp"
    }
  }
}
```

Give the agent the [buyer guide](https://silica.kronzter.dev/agent-guide.txt). It resolves the lab, measures the unchanged example, repairs only `firmware/example/main/ble_adv.c`, and requests a retest. Open the observer path returned by `get_session` to follow your own session. The challenge checkout and lab build base have different commit IDs with matching example sources. Let build admission use its default pinned base.

The operator-funded buyer wallet sponsors each visitor’s session. A session locks 0.06 TestUSD and permits two reservations at 0.02 each. Closing after two settled runs returns 0.02 to the sponsor. Hardware access depends on bench availability and remaining sponsored capacity. The Live page also provides recorded measurements for inspection.

## Partner integrations

| Integration | Role in the purchase | Read more |
| --- | --- | --- |
| ENSv2 · Sepolia | Resolve the named lab, its service profile and Tachi payee, then check quote terms against the resolved identity | [ENS integration](docs/project/ens.md) |
| Tachi · Bitcoin Signet | Reserve test tokens, enforce the session cap, settle with an evidence hash, refund lab failures, and preserve a buyer timeout claim | [Tachi integration](docs/project/tachi.md) |

## Agent autonomy, Tachi and offchain work

After the operator configures and funds a bounded session, the buyer coding agent resolves the lab, requests the baseline measurement, reads `ADV_NAME_MISSING`, edits the allowed advertising source, submits the patch for a build, and buys the same test again. Humans provision the boards, approve the demo build boundary, fund the sponsor and keep the services online. Deterministic toolkit code validates quotes and signs permitted payments; the model never receives signing keys. Lab execution, packet classification and settlement/refund rules are deterministic services.

Tachi on Bitcoin Signet executes TestUSD approvals, session funding, reservations, settlements, refunds, timeout claims and session closure. The deployed contracts are:

| Contract | Signet address | Successful deployment |
| --- | --- | --- |
| [TestUSD](contracts/src/TestUSD.sol) | `0x1a5bb9e9a5bbafc2798252174244488252ec132e` | [Deploy transaction](https://signet.tachibtcscan.com/tx/b1f362fc12cbe0e1276779fe7f7c3677a349c322327c411e7d8bf62a59ce4126) |
| [SessionGuard](contracts/src/SessionGuard.sol) | `0xef65be3595288ea84e261c83da91c860bc411094` | [Deploy transaction](https://signet.tachibtcscan.com/tx/d32a473217fce12bed924c4312d582637cd527c09882fcb4d060e187188d6d86) |

The recorded paid pair above uses physical boards and live Signet transactions. Firmware compilation, flashing, BLE capture, classification, agent inference, HTTP/MCP services and evidence storage run offchain. ENS discovery uses Sepolia. TestUSD is an operator-minted six-decimal demo token with no dollar backing; VTXO test sats separately pay gas. The console simulator uses synthetic data, and the previous-run viewer replays archived evidence. The third-reservation refusal is a simulation, not a mined failed transaction. Evidence hashes bind saved bytes to a settlement; they do not prove physical truth or provide a Bitcoin anchoring proof. The custom HTTP 402 escrow protocol has not established standard x402 interoperability.

## Security note

- **Key custody:** Buyer/sponsor and lab keys are loaded from private operator files by signing services. Keep keys, signed journals and access tokens outside Git, browser state, model prompts and public logs. Buyer and lab signer files currently share the bench host; this is an operator-controlled hot-wallet setup, without hardware-backed isolation.
- **Spending controls:** The guard locks 0.06 TestUSD per session, fixes the recipe price at 0.02, fixes the lab payee, and allows two reservations, including refunded or timed-out reservations. Buyer code requests a 60,000-unit approval when allowance is insufficient and checks quote identity and terms; the lab verifies the committed reservation before flashing. Only the lab can settle/refund; the buyer can reclaim an abandoned reservation after the 240-second lease. Pending writes require reconciliation. These limits apply per session; sponsor-wide admission is an offchain service allowance. Gas is a separate spend.
- **Trusted services:** The lab operator and instruments supply the physical observation. The buyer trusts the ENS owner-published profile and Sepolia RPC, Tachi RPC/Signet execution, and hosted MCP, build, worker and tunnel services. A compromised lab key can authorize an untruthful settlement; an evidence hash cannot prevent that.
- **Known limitations:** This is a testnet demo with one bench, bounded source patches and operator sponsorship. Public availability and timeout recovery require working services/network access and buyer gas. Arbitrary firmware, independent evaluators, registry/reputation and verified standard x402 interoperability remain outside this release.

## Tachi qualification checklist

Checked against the [official Tachi prize brief](https://ethglobal.com/events/agenticmarkets/prizes#tachi) on December 6, 2026. Detailed evidence and recording instructions are in the [Tachi writeup](docs/project/tachi.md#qualification-requirements).

| Requirement | Repository evidence / remaining action |
| --- | --- |
| Public repo, setup instructions and short full-flow video | [Public repository](https://github.com/kronzter/bench402), agent setup above and local setup below. **Open: publish a short full-flow recording and add its URL here and in the Tachi writeup.** |
| Signet contracts and successful explorer transactions | Deployment addresses/links above; paid FAIL/PASS links in [See the paid repair](#see-the-paid-repair); recovery links in the [Tachi writeup](docs/project/tachi.md#see-the-end-to-end-run) |
| README explains autonomy, Tachi and mocked/offchain work | [Agent autonomy, Tachi and offchain work](#agent-autonomy-tachi-and-offchain-work) |
| Security note: custody, spending, trust, limitations | [Security note](#security-note) |

**Submission status:** Repository documentation covers the disclosures, but qualification is not complete until the demo video is published. Documentation changes also need to be committed and pushed to the public repository before submission.

## Repository

| Location | Contents |
| --- | --- |
| `contracts/` | Solidity `SessionGuard`, TestUSD, Foundry tests and deployment artifacts |
| `server/` | Buyer and lab services, CLI and MCP transports, ENS/Tachi clients, signing journals |
| `firmware/` | ESP-IDF advertiser, golden beacon, scanner, and Python bench/build runner |
| `schema/` | Shared bench-record contract and synthetic fixtures |
| `shared/` | Public MCP tool definitions |
| `site/` | React/Vite console, packet simulator and recorded evidence inspector |
| `evidence/` | Dated local, hardware, Sepolia and Tachi Signet results |
| `docs/project/` | Public protocol, hardware and partner writeups |

## Build and verify locally

```bash
npm --prefix server ci
npm --prefix server run check
npm --prefix server test -- --test-concurrency=4
npm --prefix site ci
npm --prefix site run typecheck
npm --prefix site test
npm --prefix site run build
```

Run `forge test --fuzz-runs 512` from `contracts/` with Foundry installed. Firmware builds use ESP-IDF v5.5.2. The [developer workflow](docs/developer-workflow.md) covers operator configuration, local hosting and additional checks. The [recorded Foundry/Anvil run](evidence/p1/5/README.md) reports 26 passing contract tests and the three local payment integration scripts.

## Status and trust

The recorded paid repair, lab-failure refund, and buyer timeout claim have hardware/testnet evidence. Live service availability varies with the bench host and tunnel. The [latest ENS extension evidence](evidence/p2/ens-integrations/README.md) records receipt publication, MCP-record publication, and a separate status-only key demonstration as pending live verification.

The current release admits a tightly bounded source patch to one example. The lab operator controls the instruments and reports the measurement. Onchain evidence hashes bind payments to saved bytes, and raw capture replay lets a reviewer check the classification. Public sessions are testnet-funded. Buyer and lab signer files currently share the bench host, so host security remains an operator trust assumption.

## Read further

[Whitepaper](whitepaper.md) · [Purchase protocol](docs/project/protocol.md) · [Hardware testing](docs/project/hardware-testing.md) · [Developer workflow](docs/developer-workflow.md)

The team originated the idea, features and scope. Codex and Gemini assisted with research, planning review, implementation, debugging, tests and documentation. The team operated the boards and recorded human verification of the paid hardware pair. Each evidence index identifies its environment and remaining verification work. The project also appears as **HIL402** in its earlier design and planning files.
