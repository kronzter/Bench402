# Bench402

**A2A payments for physical hardware testing**

Implementation report · December 2026 · Hardware bench, ENSv2 on Sepolia, Tachi Bitcoin Signet

[Project](README.md) · [Protocol](docs/project/protocol.md) · [Hardware](docs/project/hardware-testing.md) · [ENS](docs/project/ens.md) · [Tachi](docs/project/tachi.md)

## Abstract

Cloud coding agents can produce firmware and exercise software tests. Verifying its physical behavior requires a device, instruments and someone to operate them. Bench402 lets a coding agent purchase that work through another agent’s service. The buyer resolves a named lab through ENSv2, admits a controlled firmware build, reserves payment on Tachi Signet, and receives serial output and an independent radio measurement. It can then edit the source and buy the same test again. The implemented service uses two ESP32-S3 boards to test Bluetooth advertising. A recorded session joins a measured failure, an agent-generated patch, a measured pass, two settlements, a simulated cap refusal and a session close. Separate drills exercise lab-failure refunds and buyer timeout recovery.

## 1. The missing physical step

A successful compile says that source code can become a program. A serial line saying “advertising started” says that the firmware reached that line. Checking the transmitted packet requires a radio receiver in the physical environment.

Today that step often sends a coding agent back to a person with a board. The person flashes the code, collects logs, and relays the result. Repeating the process after each edit makes physical access a bottleneck in the agent’s repair loop.

Bench402 makes a specific physical test a purchasable service. A buyer supplies the work, a named lab operates its equipment, and the returned measurement becomes input to the next code change. The operator sets up and maintains the bench. Within that prepared environment, the repair loop can proceed remotely.

## 2. Design principles

1. **Discover the service by name.** Resolve a service profile and payment destination before buying work.
2. **Bind the purchase to the exact job.** Carry the firmware digest, recipe, parameters, payee and amount through quote validation and reservation verification.
3. **Measure independently.** Collect the device’s serial report alongside packets captured by a second board.
4. **Pay for a valid observation.** PASS and FAIL measurements earn the same fee. Equipment failures have a recovery path.
5. **Keep durable identity across retries.** Reconcile the original purchase and transaction before starting more work.
6. **Bound the public service.** Use one recipe, controlled source changes, test tokens and a fixed reservation cap.

## 3. Participants and architecture

| Participant | Responsibility |
| --- | --- |
| Coding agent | Inspect the repo, request tests, diagnose evidence, propose the patch |
| Buyer toolkit and signer | Resolve ENS, validate terms, reserve funds and reconcile transactions |
| Lab build and dispatch services | Admit source changes and verify purchase authorization |
| Bench runner | Operate both boards, classify packets and persist raw evidence |
| Settlement worker | Freeze a bound record and settle or refund through the lab signer |
| SessionGuard | Enforce the fixed token, payee, price, reservation count and payment lifecycle |
| Public console | Display observed jobs, packets and transaction links |

```mermaid
flowchart TB
    Agent["Coding agent in challenge repo"] -->|"MCP tools"| Buyer["Buyer service"]
    Buyer --> ENS["ENSv2 profile on Sepolia"]
    Buyer -->|"Build admission and HTTP 402 purchase"| Lab["Lab service"]
    Buyer --> Signer["Operator buyer signer"]
    Signer --> Guard["SessionGuard on Tachi Signet"]
    Lab -->|"Check committed reservation"| Guard
    Lab --> Runner["Python runner"]
    Runner --> A["ESP32 A running firmware"]
    A -.->|"Radio packet"| B["ESP32 B scanner"]
    B --> Runner
    Runner --> Evidence["Saved measurement and raw logs"]
    Evidence --> Worker["Lab settlement worker and signer"]
    Worker --> Guard
    Evidence --> Console["Observer console"]
    Guard --> Console
```

The lab agent’s execution is implemented through deterministic services. The model’s reasoning belongs in source diagnosis and repair. Packet classification, flash authorization and signing have explicit programmatic checks.

## 4. Discover and authorize

The registered name is `bench402.eth` on Sepolia. Its profile publishes the lab’s HTTP endpoint, a service context, and its Tachi receiving address. The buyer validates that profile against the configured service policy and checks the responding lab’s identity.

A request for a specific test receives an HTTP 402 quote. The quote commits to the buyer session, job identity, firmware digest, recipe, parameter hash, price, payee and quote expiry. The buyer checks the terms before reserving funds.

The lab then checks a committed `RunReserved` event and guard state against its own persisted quote. A quote hash binds fields. The lab’s stored quote establishes which request it issued and is willing to execute. This division keeps the contract compact while making dispatch depend on the exact purchase.

## 5. Admit and measure

The buyer works in a public challenge checkout at `d80ec33277609361135def85cb99f47a782b6e06`. Its example sources match the lab’s pinned base `8354774b399a10b85958f195bffe9b5774083665`. An empty diff builds the baseline. A repair may change only `firmware/example/main/ble_adv.c`, with limits of 40 changed lines and 64 KiB of diff text.

The lab applies the patch in its build workspace and admits the resulting image by digest. The hardware runner uses stable board identities, checks the golden control, flashes A, and captures A’s UART alongside B’s primary advertisements for 5000 ms. Classification decodes the packet’s local-name field and compares it with `LabSensor`. The runner restores the golden firmware and records the phases and result.

This policy restricts the public challenge to a controlled repair. Operator trust in the build environment and physical instruments remains part of the demonstration’s security model.

## 6. Payment lifecycle

TestUSD has six decimals. Each session escrows 60,000 atomic units, each reservation costs 20,000, and the session permits two reservations. A refunded or timed-out reservation still consumes one of the two slots.

| Action | Authority and effect |
| --- | --- |
| Open | Buyer transfers 0.06 TestUSD into escrow with a session expiry |
| Reserve | Buyer locks 0.02 for the bound job and creates a lease |
| Settle | Lab records PASS or FAIL plus an evidence hash and receives 0.02 |
| Refund | Lab records a reason hash and returns 0.02 directly to the buyer |
| Timeout | Buyer recovers a live reservation at or after its lease deadline |
| Close | Buyer retrieves the session’s unreserved funds once live reservations reach zero |

The deployed lease lasts 240 seconds. Settlement requires chain time before the deadline. The buyer’s timeout right begins at the deadline. Every reservation has one terminal payment transition. Unknown transaction state remains pending while the original operation is reconciled.

The public demo uses an operator-funded buyer wallet and separate visitor session records. The operator also funds the buyer and lab’s Signet VTXO gas. A visitor’s coding agent invokes the toolkit while the signer processes retain their keys.

## 7. Recorded repair

The December 6 Session 7 record contains two measurements from the same device address and instruments.

| Measurement | Baseline | Agent repair |
| --- | --- | --- |
| Job suffix | `985b1ff3-e63a-44cc-9b54-2e48a45aa615` | `2003689d-ef4d-466f-b544-18a16917252d` |
| Firmware SHA-256 prefix | `efe4178d08c1` | `991b556135de` |
| Primary packet | `020106` | `0201060a094c616253656e736f72` |
| Finding | `ADV_NAME_MISSING` | `ADV_NAME_MATCH` |
| Outcome and fee | FAIL, 0.02 TestUSD settled | PASS, 0.02 TestUSD settled |

Both serial traces reported the expected name and advertising start. The independent capture exposed the absent name in the baseline. The agent’s patch added the name, its length and complete-name flag to the advertisement fields. Re-decoding the saved scanner logs reproduces both findings.

After the two runs, a third-reservation simulation reverted `RunCapExceeded`. The host count stayed at two. Session close returned the remaining 0.02 TestUSD. Separate Session 9 and Session 8 records show an equipment-failure refund and a buyer lease-timeout claim. [Hardware pair](evidence/p1/4/README.md) · [Joined receipts and drills](evidence/p2/5/README.md)

## 8. Evidence and replay

Each frozen measurement binds its record to a reservation, approved image digest and job ID. The settlement carries the Keccak-256 hash of the exact saved UTF-8 JSON bytes. A reviewer can recompute the hash, compare it with the committed settlement, and re-decode the retained scanner logs.

These checks establish consistency between the archived measurement, the payment record and the decoding algorithm. The physical provenance still depends on the lab operator and instruments. The operator controls the scanner and the files that enter the evidence process.

Local mock runs carry fixture provenance. Simulator outputs describe predicted packet behavior. Historical measurements retain their capture date and original hardware/testnet context.

## 9. Failure and recovery

| Condition | Handling |
| --- | --- |
| Mismatched quote | Buyer rejects before reserving funds |
| Unadmitted source or image | Build/dispatch policy rejects the request |
| Busy bench | Serialized admission protects the single bench slot |
| Duplicate delivery | Existing job identity and stored intent drive replay/reconciliation |
| Valid firmware FAIL | Lab receives the measurement fee |
| Confirmed instrument or restoration failure | Refund processing returns the reserved fee |
| Uncertain chain response | Persisted transaction identity drives reconciliation |
| Abandoned reservation | Buyer claims at lease expiry |

Buyer and lab signing operations persist their intent and signed transaction identity before broadcast. A single-writer lock per signer prevents concurrent writes from racing that journal. A lost response is resolved by checking the original operation and job. [Protocol details](docs/project/protocol.md)

## 10. Networks and deployment

| Item | Recorded deployment |
| --- | --- |
| Lab identity | `bench402.eth`, ENSv2 on Sepolia |
| Payment network | `tachi-signet-1`, EVM chain ID `1413695561` |
| TestUSD | `0x1a5bb9e9a5bbafc2798252174244488252ec132e` |
| SessionGuard | `0xef65be3595288ea84e261c83da91c860bc411094` |
| Lab payee | `0x588311914d94e9dbef6e4d63961899ac8804dd37` |
| Public console | `https://silica.kronzter.dev` |

The guard deployment used 823,076 gas in the recorded Signet receipt. Contract and client integration checks also ran locally with Foundry/Anvil. These historical results have dated evidence. Availability for a new physical purchase depends on the running bench host, tunnel and sponsor capacity. [Tachi proofs](docs/project/tachi.md)

## 11. Trust and current limits

The lab has authority to classify the captured result and submit settlement. The guard enforces the fee, authorized lab, reservation count and terminal states. Hardware truth relies on the instruments and operator. A compromised host can affect both evidence collection and the hosted signer processes.

The demo currently keeps buyer and lab key files on the bench host under restricted permissions. Public build admission accepts a constrained C patch, with the residual risks described in the build decision record. These are explicit trust assumptions for the controlled testnet release. [Build admission review](DECISIONS_P1.md#d-p1-010--benchpy-build-the-lab-builds-the-buyers-repair-from-a-diff)

| Failure or compromise | Consequence and boundary |
| --- | --- |
| Buyer model proposes an invalid patch or purchase | Admission and buyer policy checks constrain the request; the guard enforces its fixed session rules |
| Lab operator or host reports fabricated measurements | The operator controls physical provenance; saved logs and hashes support inspection of the reported record |
| Bench host and signer files are compromised | Both hosted wallet identities are exposed to the host compromise; the session cap applies to each session |
| Lab stops responding after reservation | The buyer can reclaim the reserved fee after the lease deadline |
| Network response is lost after broadcast | The persisted operation is reconciled against its original transaction identity |

The implemented service supports one bench and `ble.adv`. Generic uploads, GATT tests, multi-lab routing, reputation, and additional attestation mechanisms require further work. Standard x402 interoperability requires its own compatible-client demonstration. The latest ENS extension record lists receipt publication, MCP-record publication and status-key delegation as awaiting live operator verification. [ENS extension status](evidence/p2/ens-integrations/README.md)

## 12. Direction and contributions

The broader opportunity is for cloud agents to purchase work involving physical devices, then act on the returned observations. Additional recipes and instruments can extend that pattern after the single-bench workflow is fully rehearsed. The current two-board repair establishes a concrete starting point with repeatable measurements and bounded payments.

The team developed the idea, feature choices and scope. Codex and Gemini helped research the space, review plans, implement and debug components, run checks and write documentation. The bench owner verified both paid runs physically and checked the repaired name on a phone. Evidence files retain the individual test environments, revision references and verification notes. [Recorded human verification](evidence/p1/4/README.md)
