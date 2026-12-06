# Bench402 and Tachi

**A coding agent buys a physical measurement, with payment and recovery rules enforced on Bitcoin Signet.**

[Overview](../../README.md) · [Whitepaper](../../whitepaper.md) · [Purchase protocol](protocol.md)

## Qualification requirements

Reviewed December 6, 2026 against the [official Agentic Markets Tachi prize brief](https://ethglobal.com/events/agenticmarkets/prizes#tachi) and [Tachi EVM guide](https://docs.tachibtc.com/evm/). The brief asks for a deployed Signet contract and a working end-to-end agent flow, plus these four submission requirements:

| Requirement | Evidence and status |
| --- | --- |
| Public repo with setup instructions and a short full-flow video | [Public source](https://github.com/kronzter/bench402), [buyer setup](../../README.md#try-it-with-your-agent), [local checks](../../README.md#build-and-verify-locally), [operator setup](../developer-workflow.md#local-website-and-own-agent-mcp). **Video URL pending; this requirement is incomplete.** |
| Contracts on Tachi Bitcoin Signet and successful explorer transactions | Addresses and deployment links in [Deployment](#deployment); reserve, settle, close, refund and timeout links below |
| README explains autonomous behavior, Tachi use and mocked/offchain work | [Explicit README disclosure](../../README.md#agent-autonomy-tachi-and-offchain-work) |
| Short security note covering custody, spending controls, trusted services and limitations | [README security note](../../README.md#security-note), checked against the guard, buyer toolkit and signer implementation |

The saved records support the historical paid hardware flow. They do not replace the required video or a fresh service-availability check. Publish the documentation changes to the public repository before submission. AI assistance: Codex performed this documentation audit; human review of the edits and final submission remains pending.

### Demo recording still required

Publish a 2–4 minute recording and link it from this section and the README checklist. Show the buyer prompt and live ENS lookup, the HTTP 402 quote and committed reservation, the physical baseline FAIL, the agent's source edit and distinct build hash, and the paid PASS from the same recipe. Finish with the third-reservation simulation and unchanged two-run bench count, and open the successful Signet explorer links. Label any trimmed waits, prepared repair, replay or simulator footage. The existing [Session 7 evidence](../../evidence/p2/5/README.md) supplies the run references; it is not itself a video.

## Why the agent needs it

A remote hardware job has a price, a duration and a failure boundary. The buyer needs to pay for a valid observation, recover funds when the lab fails, and stay within the agreed budget. Tachi hosts the Solidity contracts that enforce those terms while the ESP32 bench performs the work.

Bench402’s HTTP 402 response quotes a specific test. The buyer validates that quote, reserves TestUSD through `SessionGuard`, and presents the committed reservation to the lab. The lab checks the reservation against its stored job before flashing. This is the implemented Bench402 escrow protocol. Standard x402 compatibility remains a future interoperability check.

## Integration map

| Tachi feature | Use in Bench402 | Implementation |
| --- | --- | --- |
| EVM execution on Bitcoin Signet | Deploy TestUSD and SessionGuard | [Deployment client](../../server/src/signet-write.ts) |
| TypeScript SDK 0.3.0 | Network reads, transaction submission, receipt verification and VTXO queries | [Signet client](../../server/src/signet.ts) |
| Test-token escrow | Reserve 20,000 atomic units per measurement | [SessionGuard](../../contracts/src/SessionGuard.sol) |
| Contract events | Bind reservation terms and settlement evidence hashes | [Lab service](../../server/src/lab-service.ts) |
| VTXO gas | Fund buyer and lab writes, with preflight readiness checks | [Gas preflight](../../server/src/signet-preflight.ts) |
| Committed transaction state | Reconcile original operations before further signing | [Transaction journal](../../server/src/signet-tx.ts) |

The public buyer wallet sponsors isolated visitor sessions. The sponsor supplies TestUSD for tests and spendable VTXO sats for transaction fees. TestUSD uses six decimals, so 20,000 units equal 0.02 TestUSD. The lab wallet separately needs VTXO gas for settlement and refund calls.

## See the end-to-end run

Session 7, recorded December 6, 2026, paid for the same `ble.adv` test before and after the agent’s patch.

| Step | Committed receipt or recorded proof |
| --- | --- |
| Reserve the baseline test | [Run 4 reservation](https://signet.tachibtcscan.com/tx/3d362dc80700e6fe39f58535ffe3bba8b3fd576776d3ffe4d4eb780fb6f74798) |
| Pay for the flags-only FAIL | [Run 4 settlement](https://signet.tachibtcscan.com/tx/340afb56d24e3407bfb8e6eba6951e4bb327111486ac77b2bcc343da6bb5d891) |
| Reserve the repaired build | [Run 5 reservation](https://signet.tachibtcscan.com/tx/153e8d3e2b1fff417f892ec2573665f140a75f98aae6f2c5ec3f14b553ecb5f6) |
| Pay for the measured PASS | [Run 5 settlement](https://signet.tachibtcscan.com/tx/7e0f164823a28958add9a88710110b0b1dc400bd9f7ad218bbac5b54de23c844) |
| Check the third reservation | [Simulation returned RunCapExceeded](../../evidence/p2/5/session-7-cap-simulation.json) |
| Return unused funds | [Session close](https://signet.tachibtcscan.com/tx/827faee280d4ce4f6bea9221031200e801ffbcf668a34f5bdfde0681d2074427) |

The lab received 0.04 TestUSD in total. The session still held 0.02 when the cap simulation reverted. The physical execution count remained two, and close returned that 0.02 to the sponsor. The [joined evidence](../../evidence/p2/5/README.md) ties these payments to the two firmware digests, packets and job IDs.

Separate drills show the two recovery paths. Disconnecting the scanner after reservation led to a committed [refund](https://signet.tachibtcscan.com/tx/b9fcdfc588be063b8d55da208219c6bbd52405a7f9c768e036700e918ff87f2c). An abandoned reservation produced a successful buyer [timeout claim](https://signet.tachibtcscan.com/tx/b7716c60781532ae12a1dbf5fcb4633fe7d26221884a0a682f2924ea125cb4c4) after the lease expired. These are Session 9 and Session 8 respectively. [Refund record](../../evidence/p2/5/drill-1-refund.json) · [Timeout record](../../evidence/p2/5/drill-2-timeout.json)

## Deployment

| Item | Recorded value |
| --- | --- |
| Network | `tachi-signet-1`, EVM chain ID `1413695561` |
| TestUSD | `0x1a5bb9e9a5bbafc2798252174244488252ec132e` · [successful deployment](https://signet.tachibtcscan.com/tx/b1f362fc12cbe0e1276779fe7f7c3677a349c322327c411e7d8bf62a59ce4126) |
| SessionGuard | `0xef65be3595288ea84e261c83da91c860bc411094` · [successful deployment](https://signet.tachibtcscan.com/tx/d32a473217fce12bed924c4312d582637cd527c09882fcb4d060e187188d6d86) |
| Lab payee | `0x588311914d94e9dbef6e4d63961899ac8804dd37` |
| Buyer | `0x791dac27b928c6e5d44aed88e1e47521a16f1eb4` |
| Guard deployment gas | 823,076, recorded in the Signet deployment receipt |
| Reservation lease | 240 seconds |

[Guard deployment](../../evidence/p2/3/guard-deploy-proof.json) · [Token deployment and mint](../../evidence/p2/1b/signet/README.md)

## Developer experience

The team used Solidity and Foundry locally and the pinned Tachi SDK for Signet operations. An early guard deployment measured 1,386,043 gas on Anvil. We compacted it to fit the documented 1,000,000 gas transaction cap, then deployed and checked the resulting guard on Signet. The runtime node-info response also exposed an EVM chain-ID field missing from the installed SDK’s type, so the client validates that field explicitly. [Gas-cap decision](../../DECISIONS_P2.md#d-p2-008--compact-sessionguard-below-signets-1000000-gas-cap) · [Network validation decision](../../DECISIONS_P2.md#d-p2-005--local-signer-journals-and-explicit-network-identity)

Funding was the main onboarding difficulty reported by the team. Faucet BTC appeared as Active in TAURUS Vault, while contract deployment reported “need 145 sats, have 0 spendable.” The team also encountered RPC errors in the vault interface and used a custom SDK TxDeposit script to obtain spendable VTXOs. This account records the builder’s experience. The committed deployment and payment receipts establish that subsequent Signet operations succeeded.

A useful onboarding improvement would be a guided path from faucet funding through vault state to spendable VTXO gas and the first contract deployment. Displaying the vault balance and spendable gas side by side would clarify which stage remains. Once funded, inspectable receipts supported the complete reservation, settlement and recovery flow.

## Trust and remaining work

Agent reasoning, builds, hardware execution and evidence storage run offchain; ENS discovery is on Sepolia. TestUSD is a mintable demo asset, the simulator is synthetic, and the previous-run viewer is recorded evidence. The public sponsor wallet is operated by the team. See the [README disclosures](../../README.md#agent-autonomy-tachi-and-offchain-work) and [security note](../../README.md#security-note) for custody, session limits, trusted services and known limitations. Neither standard x402 compatibility nor independent hardware truth is established by this demo.

The contract enforces price, payee, reservation cap, authorized settlement and terminal payment states. The operator controls the hardware and the evidence submitted with a settlement. A hash lets a reviewer compare archived bytes with the receipt. Independent confidence in the physical capture depends on the operator and instrument setup.

The [Foundry/Anvil evidence](../../evidence/p1/5/README.md) covers local contract checks and integration scripts. The linked Signet records cover the historical live payments. A new demonstration needs fresh bench availability, sponsor TestUSD and VTXO gas readiness.
