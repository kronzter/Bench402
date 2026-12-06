# Bench402 ENS integrations implementation plan

> **For agentic workers:** Use Superpowers `executing-plans` task by task. Check off verification steps only after recording observed results. The deliverable for the current request is this plan file.

**Goal.** Let a judge connect to Bench402 by ENS name, verify one historical paid measurement against Tachi Signet, and see ENSv2 enforce a status-only permission.

**Architecture.** Add two read-only server CLIs and a short operator runbook for ENS writes. Reuse the existing Sepolia client, Tachi transaction verifier, deployed SessionGuard, public MCP handler, and recorded Session 7 evidence.

**Tech stack.** Node 22+, TypeScript, viem `2.58.10`, and `@tachibtc/tachi-sdk-ts` `0.3.0` from the existing server lockfile.

**Spec.** Follow the [builder instructions](../../../AGENTS.md), [MVP action plan](../../../MVP_ACTION_PLAN.md), [P2 decisions](../../../DECISIONS_P2.md), and [ENS extensions backlog](../../../EXTENSIONS_V2.md). MCP discovery adds the existing V1 MCP record. The receipt and status drill are bounded versions of the V2 receipt-name and hot-key ideas.

## Constraints and schedule

- During future implementation, prepare code, tests, and operator instructions locally. Start test execution and live changes after the board is back and Cloudflare access is restored. Push only after verification passes.
- Keep the work outside quote validation, signing, reservation, settlement, firmware, dispatch, and the bench v1 schema. Use recorded Session 7 for the hardware sequence. The new checks require zero new bench runs.
- The operator has confirmed access to the ENS resolver admin wallet. Use it for resolver administration. Keep the fresh status key and all signer files out of the repo, browser, prompt, and evidence.
- Planning checks found `agent-endpoint[mcp]` and `hil.status` absent on Sepolia. The parent and proposed receipt child routed to `0x12216957D95e3Cc6d7ef902b7db5553406A07A84`. Signet returned the committed Run 4 settlement. A plain GET to the judge URL returned HTTP 530. Recheck these conditions during verification.

## Task 1 — Verify the paid FAIL by ENS name

- [ ] Add `npm --prefix server run ens:verify-receipt -- <name>` in `server/package.json` with a read-only entry point in `server/src/ens-verify-receipt.ts`. Accept `r-0004.bench402.eth` or its parent fallback `bench402.eth`. Use `ensClient()` for Sepolia text resolution and `verifyGuardTx()` from `server/src/signet.ts` with the deployed guard pinned from the [deployment proof](../../../evidence/p2/3/guard-deploy-proof.json).
- [ ] Parse `hil.receipt` as JSON with `runId` as a positive decimal string, `outcome` as `PASS` or `FAIL`, `evidenceHash` as a `0x`-prefixed 32-byte hex value, and `txHash` as a 64-character unprefixed hex value for the Tachi SDK. Require exactly one matching `RunSettled` event for the run, outcome, and hash from the pinned guard in a successful, committed transaction. Map `PASS` to `1` and `FAIL` to `2` using the deployed contract enum. Print the resolved name, matched fields, and explorer link on success. Report missing, malformed, unavailable, or mismatched proof on stderr with a nonzero exit.
- [ ] Prepare a focused test for the recorded FAIL and a receipt whose hash differs from the event. Use the [Session 7 Run 4 artifact](../../../evidence/p2/5/session-7-paid-fail.json) to build the published record. Its settlement hash is `340afb56d24e3407bfb8e6eba6951e4bb327111486ac77b2bcc343da6bb5d891`.
- [ ] During verification, check the child's live resolver and simulate a single `setText` write with the deployed resolver ABI. Publish only `hil.receipt`, wait for confirmation, read it back through the Universal Resolver, and run the verifier. If the existing resolver cannot serve the child record, publish it on `bench402.eth` and verify that name. Use the actual published name in the README with a link to the existing public replay. Describe the result as verification of the guard's recorded outcome and evidence hash for a historical run.

## Task 2 — Connect to the judge MCP by ENS name

- [ ] Add `npm --prefix server run ens:connect -- <registered-name>` in `server/package.json` with a read-only entry point in `server/src/ens-connect.ts`. Normalize the name, require Sepolia, and read only `agent-endpoint[mcp]` through `ensClient()`. Require a credential-free HTTPS URL with path `/mcp`, with no query or fragment. Print a shell-safe `codex mcp add bench402 --url '<resolved URL>'` command. Report missing or invalid records on stderr with a nonzero exit. Supply no default MCP URL.
- [ ] Prepare a focused test for absent or invalid records. Document the new command alongside the existing setup in the README. Keep `agent-endpoint[http]` and its discovery and quote verification callers on the existing path.
- [ ] During verification, restore the Cloudflare route to the existing judge service. Put the judge in its existing offline mode with `JUDGE_MAX_SPONSORED_SESSIONS=0` and confirm live sessions are unavailable before sending `initialize`. Verify `https://judge.kronzter.dev/mcp` serves the MCP protocol, then simulate and publish only `agent-endpoint[mcp]`. Wait for confirmation and read it back independently.
- [ ] From a second network with a clean client and no MCP URL configured, run `ens:connect` and use the resolved URL for `initialize`, `notifications/initialized`, `tools/list`, and `get_recorded_evidence`. Carry the returned `Mcp-Session-Id` through the session and omit it from published evidence. Confirm the tool list and offline evidence response. Show the Session 7 paid FAIL, repair, paid PASS, and third-purchase simulation with count still two using the [P2 replay](../../../evidence/p2/5/README.md) and [P1 counts](../../../evidence/p1/4/README.md). Record the current handshake separately from those historical hardware results.

## Task 3 — Demonstrate a status-only ENS key

- [ ] Document the drill in the operator instructions. Resolve `bench402.eth` on Sepolia and confirm the deployed resolver ABI and admin authority before sending. Use a fresh funded Sepolia key. Grant only the `hil.status` text-key setter permission via the resolver's deployed scoped-grant interface. Record the grant transaction and scope. A resolver text-key grant covers that key on names served by the resolver instance.
- [ ] During verification, read the current explicit Tachi receiving address for coin type `3561179209`. From the fresh key, simulate and publish a timestamped `hil.status` value describing the drill or recorded-evidence availability. Confirm the transaction and read the value back through ENS.
- [ ] Against the same resolver, simulate `setAddress` for `bench402.eth` and coin type `3561179209` from the status key using a different valid address. Require the deployed resolver's authorization error and save the decoded result as a simulation. Read back the original payout address to verify the result. Use the [ENS Permissioned Resolver documentation](https://docs.ens.domains/ensv2/permissioned-resolver/) for the role model and the deployed ABI for exact calls.

## Verification and push gate

- [ ] Once the board and Cloudflare access are back, run `npm --prefix server run check` and `npm --prefix server test`. Capture exit codes and results. Check the final diff for changes outside the approved CLI, tests, and documentation scope.
- [ ] Record the implementation revision, commands, observations, explorer links, AI assistance, and human verification in `evidence/p2/` and link the proof in `TRACKER_P2.md`. Record the additive ENS scope in `DECISIONS_P2.md`. Label the new Sepolia transactions, the live Signet read, the authorization simulation, the live MCP handshake, and the recorded hardware run with their actual provenance.
- [ ] Confirm all three live proofs pass, then commit and push the verified implementation and evidence. If a check fails or the live service remains unavailable, keep the changes local and record the blocker.
