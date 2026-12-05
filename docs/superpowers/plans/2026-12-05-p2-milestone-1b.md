# bench402 · P2 Milestone 1B Implementation Plan

> **For agentic workers:** Use Superpowers `executing-plans` to implement this plan task by task. Check a box only after recording its observed result.

**Goal.** Give a fresh buyer client a registered ENSv2 name on Sepolia and reach the lab it advertises. Deploy TestUSD on Tachi Signet, commit a mint and independently verify its effect. Deliver the commands and evidence another person needs to repeat the reads without a signer.

**Architecture.** P2 owns the public HTTP service, independent ENS reader, local signing clients and contracts. A read-only status endpoint makes discovery testable before the physical runner is connected. P1's completed 1A evidence is accepted by replay. The first paid hardware job is milestone 3.

**Tech stack.** TypeScript, an ENSv2-compatible viem release, the official Tachi TypeScript SDK, Solidity, Foundry and Anvil. Use Python and jsonschema for P1's existing verifier. Pin implementation dependencies in manifests and lockfiles and verify the APIs against the installed versions.

**Spec.** Use the [MVP action plan](../../../MVP_ACTION_PLAN.md), [two-person agreement](../../../HIL402_TWO_PERSON_PLAN.md) and [P2 tracker](../../../TRACKER_P2.md) for scope. Use [BUILD_V1](../../../BUILD_V1.md) for component details and the [README](../../../README.md) for evidence requirements. Follow the [P1 plan](2026-12-05-p1-milestone-1a.md) and [incoming handoff](../../handover/2026-12-05-p1-to-p2-after-1a.md) for the delivery workflow.

## Execution status — 2026-12-05

Local implementation and verification: [evidence index](../../../evidence/p2/1b/README.md). Live provisioning and human network verification remain open; use the [operator runbook](../../handover/2026-12-05-p2-1b-provisioning.md). Checkboxes below are marked only for fully observed local steps. Mixed local/live steps remain unchecked. D-P1-001 is accepted; D-P1-005 is left unaccepted under explicit AGENTS rule 7 (D-P2-001). Guard deployment exceeds Signet's cap and remains local-only until milestone 3 compaction (D-P2-004).

## Global constraints

- Keep the Gate 0 CLI and [measurement schema](../../../schema/bench-v1.schema.json) locked. The [quote fixture](../../../schema/fixtures/402-quote.json) illustrates six-decimal pricing and field shapes. Its addresses, resource URL, hashes and clocks are synthetic.
- Use one bench, the same `ble.adv` recipe and the actual registered name. Preserve provenance for hardware, fixture, Anvil, Sepolia and Signet observations.
- Keep signing keys in the operator's local signer. Expose read-only diagnostics to public clients. Keep private keys, seeds, RPC credentials and access tokens out of chat, command transcripts, Git and public responses.
- Work through provisioning and local development concurrently. Record each settled choice or deviation before or with the relevant change in [DECISIONS_P2.md](../../../DECISIONS_P2.md). Use its next free entry number and status conventions. A change affecting P1 requires acknowledgement before treating the interface as agreed.

## 1. Accept P1's completed 1A

- [x] Compare [P1's tracker](../../../TRACKER_P1.md), [P1 decisions](../../../DECISIONS_P1.md) and [hardware evidence](../../../evidence/p1/1a/README.md). Replay from the repository root with Python and jsonschema available. Save the revision, command, output and exit status under `evidence/p2/1b/local/`.

  ```sh
  PYTHONPATH=firmware/runner python3 firmware/runner/verify_1a.py evidence/p1/1a/bench-fail.json evidence/p1/1a/bench-pass.json
  ```

- [x] Expect schema-valid records and raw-log reproduction of 45 buggy primary packets with `FAIL / ADV_NAME_MISSING` and 44 fixed primary packets with `PASS / ADV_NAME_MATCH`. Check distinct job IDs and flashed SHA-256 values, identical boards, DUT address, expected name `LabSensor`, recipe and 5,000 ms window. Scan responses are separate from primary evidence. Record this as local replay of P1's hardware captures. Link P1's reported source revision `d2e160a` and phone-scanner check.
- [x] On success update the shared [tracker](../../../TRACKER.md) 1A row to `LIVE_HARDWARE` with P1's proof and P2's replay. Retain P2's ownership dash for 1A. If replay disagrees, record exactly which record or field failed and continue the independent network work.
- [ ] Record P2 acknowledgement of D-P1-001 (Python runner with stable subprocess CLI) and D-P1-005 (team-approved disclosure change). Reconcile rule 7 in [AGENTS.md](../../../AGENTS.md) with the approved decision. Preserve human verification and applicable event submission requirements. In the outgoing handoff confirm the admitted artifact will be the exact binary file, its digest will be compared, and job IDs may use the schema's full 1–128-character range.

## 2. Start provisioning and establish the build

| When | What the operator supplies | What the agent does |
|---|---|---|
| Before coding | Checkout containing this plan and access to Superpowers. | Read the linked specs and directory instructions. Provide the public setup steps while local tests proceed. |
| Before ENS writes | A locally controlled Sepolia signer, Sepolia ETH for gas, and approval for the name registration and record writes. | Check the current ENSv2 Sepolia deployment and availability. Guide minting registration MockUSDC, bounded registrar approval and commit/reveal registration. Record the actual registered parent and owner. Try `esp32-ble.hil402.eth` only if the team controls that parent. Use the registered parent directly if child provisioning stalls. |
| Before Signet writes | Separate buyer and lab test wallets, their public identities, test sats and local access to the lab signer. | Guide the documented deposit flow. Verify spendable VTXOs for both identities, SDK-derived EVM addresses and the estimated gas budget before deployment. Use the effective wallet signing key when deriving the receiving address. |
| Before external discovery test | Hosting or tunnel access for a public HTTPS service, plus a second network or independent client. | Deploy the status handler, establish its stable URL and confirm external reachability before publishing records. |
| Before closeout | Human review of the resolver result, endpoint response, committed write and balance change. | Supply read-only reproduction commands, collect the actual observations and record who checked them and when. |

- [x] Use the [ENS documentation index](https://docs.ens.domains/llms.txt), [ENSv2 developer guide](https://docs.ens.domains/ensv2/tutorial-app-developers/) and [deployment table](https://docs.ens.domains/learn/deployments/) for ENS reads and registration. Use the [Tachi SDK](https://docs.tachibtc.com/) and [EVM guide](https://docs.tachibtc.com/evm/) for deposits, signing, receipts and state reads. These direct sources cover 1B. Context7, the Tachi MCP and a separate Tachi skill are optional.
- [x] Read [server instructions](../../../server/AGENTS.md) and [contract instructions](../../../contracts/AGENTS.md). Put TypeScript commands and tests in `server/` and Foundry sources and tests in `contracts/`. Commit manifests, lockfiles and the public ABI used by the client. Record actual Node, SDK, compiler and Foundry versions with evidence. Compile for a Tachi-supported EVM target and check deployment gas against Signet limits.

## 3. Prove ENS discovery from the name alone

- [ ] Write an HTTP test for `GET /health` that expects a 200 JSON response with service `bench402`, recipe `ble.adv` and `hardwareDispatchAvailable: false`. Run it before and after implementing the handler. Serve the endpoint without signer access. Deploy it to the operator's HTTPS host.
- [ ] Add a publisher and a separate read-only command, exposed from `server/` as `npm run ens:resolve -- "$LAB_NAME"`. The name is the only service-discovery input. Use the Sepolia public client and its supported Universal Resolver lookup. Discover the current resolver afresh for writes. Publish an owner-managed text record `agent-endpoint[http]` with the full health URL, `agent-context` with bench identity and recipe, and the chain-specific receiving address for the verified Tachi chain ID. Use the ENSIP-11 EVM coin type (chain ID with the high bit set) and verify the returned address bytes against the lab identity. Document the custom HTTP record key and trust model in the P2 decision log.
- [ ] Test missing endpoint, missing receiving address, unreachable endpoint and an unrelated site returning HTTP 200. Each must give an actionable error and nonzero exit. A successful read must return the exact name, network, endpoint, receiving address, profile and matching health response.
- [ ] Run the reader externally in a clean process with only the name and read-only Sepolia network access. Remove publisher config, cached records and any configured lab URL. Save UTC time, published record transaction references, resolver result and response under `evidence/p2/1b/sepolia/`. Commit the tested implementation and link the source revision in the evidence index.

## 4. Prove a committed Signet write

- [x] Implement and test a six-decimal TestUSD with standard transfer and bounded approval support and lab-authorized minting. Tests must show the intended buyer balance increase, correct decimals, and rejection of an unauthorized mint. Export the compiled ABI and bytecode for the client.
- [ ] Use the pinned Tachi SDK against Signet. Verify network identity and expected sender, estimate gas, deploy the tested bytecode, confirm successful committed deployment and check runtime code. From `server/`, expose separate commands `npm run signet:deploy`, `npm run signet:mint` and `npm run signet:verify`. Set public contract, recipient and transaction identifiers in the verifier's public configuration. Only the first two commands need a signer.
- [ ] Read the buyer's balance before minting. Mint 60,000 atomic units to the buyer. Persist the operation ID, intended terms and signed transaction identifier locally before broadcast. Serialize writes per signer and refresh spendable inputs after deployment. On a lost response, query the original transaction and its receipt before taking further action.
- [ ] Wait for successful execution and committed status. Use a fresh read-only client to read decimals and buyer balance at the deployed address. Require an exact increase of 60,000 atomic units and a matching mint event. Save deployment and mint identifiers, contract, recipient, before/after balances, commitment observation, timestamp and explorer links where available under `evidence/p2/1b/signet/`. Test the verifier with a failed receipt, wrong recipient and pending write. A pending write remains open for reconciliation.

## 5. Exercise the session guard on Anvil while provisioning

- [x] Write Foundry tests first for the MVP session guard. Open a funded 60,000-unit session through a bounded allowance. Reserve two distinct quotes at 20,000 each and settle both. Assert a lab increase of 40,000 and 20,000 remaining. A third valid, distinct quote must reach the two-run-cap refusal. Close the session and recover the unspent balance.
- [x] Use fresh sessions for duplicate quote, wrong caller, expired quote, unauthorized settlement, lab refund and buyer timeout tests. Check escrow balances before and after each terminal operation. A live reservation cannot be withdrawn by closing the session. Test immediately before and at lease expiry, and verify settle and timeout cannot both transfer funds for one reservation.
- [x] Run the same open/reserve/settle, refund and timeout paths from the TypeScript client on Anvil using the exported ABI. Include an expected refusal, and assert the observed revert reason and final balances. Save the actual Anvil startup and client commands with their outputs. Keep this local exercise independent of the live Signet mint.
- [x] From `contracts/`, run `forge fmt --check`, `forge lint` and `forge test --fuzz-runs 512`. Check relevant storage layouts and cross-runtime encoding vectors. Commit the working contract, client tests and reproduction steps together. Label these results `LOCAL_PASS`.

## 6. Verify, update trackers and hand off

- [ ] Create `evidence/p2/1b/README.md` as the index for `local/`, `sepolia/` and `signet/`. For each claim include the environment, UTC timestamp, working directory, copyable command, tested commit, tool versions, expected result, observed result, artifact links and limitations. Show the real public name, addresses and source permalinks. Sanitize transcripts before committing them.
- [ ] After the final functional edit, rerun local tests, resolve the registered name and fetch its endpoint externally, and re-read the original Signet receipt and committed state. Have a human reproduce the public checks. Preserve earlier balance observations with the mint receipt so subsequent token transfers cannot obscure the original proof.
- [ ] Update the 1B rows in both P2 and shared trackers to `LIVE_TESTNET` when independent discovery reaches the correct service **and** the successful committed write has a verified effect. Link both proofs and the human verification. Record partial/local results individually. If an external prerequisite prevents closure, record the blocker, successful checks and exact resume command.
- [ ] Deliver `docs/handover/YYYY-MM-DD-p2-to-p1-after-1b.md` using the actual completion date. Include the tested revision, actual name, endpoint, Signet contract and write, local guard results, read-only commands, evidence paths, decision acknowledgements and outstanding issues. Request the milestone 2 runner command, both real outputs, disconnect drill and paths/digests of the exact admitted images. P1 can reproduce the 1B reads without a wallet or either board.

**Exit decision.** The public resolver and endpoint plus a committed Signet state change establish 1B. Local guard results, dated evidence and the P2 handoff make the work reproducible. Keep the joined paid run, physical refund drill, buyer MCP and public console in their assigned milestones.
