# Bench402 ENS Integrations Operator Runbook & Handover

**Date:** 2026-12-06  
**Branch:** `main`  
**Plan:** [2026-12-06-ens-integrations.md](../superpowers/plans/2026-12-06-ens-integrations.md)  
**Decisions referenced:** [D-P2-018](../../DECISIONS_P2.md#d-p2-018--additive-ens-receipt-verification-mcp-discovery-cli-and-status-only-key-runbook)  
**Evidence index:** [evidence/p2/ens-integrations/README.md](../../evidence/p2/ens-integrations/README.md)

---

## Current State & Blockers (`2026-12-06`)

- **Local implementation (`LOCAL_PASS`):**
  - `npm --prefix server run ens:verify-receipt -- <name>` ([server/src/ens-verify-receipt.ts](../../server/src/ens-verify-receipt.ts))
  - `npm --prefix server run ens:connect -- <registered-name>` ([server/src/ens-connect.ts](../../server/src/ens-connect.ts))
  - Unit tests in [ens-verify-receipt.test.ts](../../server/test/ens-verify-receipt.test.ts) and [ens-connect.test.ts](../../server/test/ens-connect.test.ts); `agent-endpoint[http]` and `ens:resolve` unchanged.
- **Live read-only baseline observed (`2026-12-06`):**
  - **Sepolia ENS:** Both `bench402.eth` and `r-0004.bench402.eth` resolve to PermissionedResolver `0x12216957D95e3Cc6d7ef902b7db5553406A07A84` (EIP-1967 implementation `0x115eb53f0c60696633855f90b138178fb40b2b2c`). `hil.receipt`, `agent-endpoint[mcp]`, and `hil.status` are currently unset (`null`). Tachi receiving address (`coinType = 3561179209` / `0xd4434849`) is `0x588311914d94e9dbef6e4d63961899ac8804dd37`.
  - **Tachi Signet (`tachi-signet-1`):** `verifyGuardTx` on Session 7 Run 4 settlement `340afb56d24e3407bfb8e6eba6951e4bb327111486ac77b2bcc343da6bb5d891` against pinned guard `0xef65be3595288ea84e261c83da91c860bc411094` returns `committed` with `RunSettled(runId: "4", outcome: 2, evidenceHash: "0x8ed0fc0561c181b12e26232c94422174692ea6074703c5bec3a85b33e0bdc55f")`.
  - **Resolver permissions:** Local `SEPOLIA_SIGNER_FILE` (`0x141c4D64A4eeCb1a1780B24b184EFf748aC36D6d`) holds scoped setter roles only for `agent-endpoint[http]`, `agent-context`, and `coinType = 3561179209`. Attempting `setText(..., "hil.receipt", ...)` reverts with `EACUnauthorizedAccountRoles` (`0x4b27a133`). Resolver admin authority belongs to `0x36b7c556c584d65bd44ae57656b64b68bb88e2cf`.
- **Active live blockers (keep changes local until cleared):**
  1. `https://judge.kronzter.dev/mcp` and `https://bench402.kronzter.dev/health` currently return HTTP `530` (Cloudflare tunnel origin offline on P1 Windows host).
  2. Resolver admin wallet (`0x36b7c556c584d65bd44ae57656b64b68bb88e2cf`) access is required to publish `hil.receipt`, `agent-endpoint[mcp]`, and the `hil.status` scoped grant.
  3. A fresh funded Sepolia status key is required outside the repo, browser, logs, and prompts for Task 3.

---

## Verified Deployed PermissionedResolver Interface (`0x12216957D95e3Cc6d7ef902b7db5553406A07A84`)

Confirmed from live Sepolia transactions (`0x7a3b0a32…`, `0x6ec68e21…`, `0xee34fd74…`) and live `eth_call` revert data:

- `grantSetterRoles(bytes data, address account)` (`0xccd3eaff`): grants the setter role for the specific selector + first argument encoded in `data` (e.g., `setText` key or `setAddress` coinType) to `account`. On ENSv2's PermissionedResolver, a text-key grant covers that key on names served by the resolver instance (`ROLE_SET_TEXT = 0x10`, `ROLE_SET_ADDR = 0x01`).
- `setText(bytes name, string key, string value)` (`0xc7279f88`), where `name` is DNS-encoded (`packetToBytes` from `viem/ens`).
- `setAddress(bytes name, uint256 coinType, bytes addressBytes)` (`0xb4436dde`).
- `EACUnauthorizedAccountRoles(uint256 resource, uint256 roleBitmap, address account)` (`0x4b27a133`).

Reference: [ENS Permissioned Resolver documentation](https://docs.ens.domains/ensv2/permissioned-resolver/).

---

## Task 1 Operator Steps — Publish & Verify `hil.receipt`

1. Build the exact `hil.receipt` JSON from [session-7-paid-fail.json](../../evidence/p2/5/session-7-paid-fail.json):
   ```json
   {"runId":"4","outcome":"FAIL","evidenceHash":"0x8ed0fc0561c181b12e26232c94422174692ea6074703c5bec3a85b33e0bdc55f","txHash":"340afb56d24e3407bfb8e6eba6951e4bb327111486ac77b2bcc343da6bb5d891"}
   ```
2. Using the resolver admin wallet (`0x36b7c556c584d65bd44ae57656b64b68bb88e2cf`, or a key granted `hil.receipt` via `grantSetterRoles`), simulate a single `setText` write on `0x12216957D95e3Cc6d7ef902b7db5553406A07A84` for `r-0004.bench402.eth` with key `hil.receipt` and the JSON above.
   - Publish only `hil.receipt`, wait for Sepolia confirmation, and read it back via the Universal Resolver (`ensClient().getEnsText`).
   - If the resolver setup rejects or cannot serve `r-0004.bench402.eth`, publish `hil.receipt` on `bench402.eth` instead.
3. Verify from an independent read-only shell:
   ```bash
   npm --prefix server run ens:verify-receipt -- r-0004.bench402.eth
   # Or fallback if published on parent:
   npm --prefix server run ens:verify-receipt -- bench402.eth
   ```
4. Update [README.md](../../README.md) with the actual published name and a link to the existing public replay (`evidence/p2/5/README.md`), describing the check as verification of the guard's recorded outcome and evidence hash for historical Session 7 Run 4.

---

## Task 2 Operator Steps — Restore Judge Route, Publish `agent-endpoint[mcp]`, and Verify Offline MCP

1. On the bench host, restore the Cloudflare tunnel route for `judge.kronzter.dev` → `http://127.0.0.1:4030`.
2. Start `judge-cli.ts` in offline/sponsored-exhausted mode (`JUDGE_MAX_SPONSORED_SESSIONS=0`) and verify:
   - Live session allocation is unavailable (`POST /api/sessions` / `get_session` reports live sessions unavailable).
   - `POST https://judge.kronzter.dev/mcp` serves MCP `initialize`.
3. Using the resolver admin wallet (or scoped grant), simulate and publish **only** `agent-endpoint[mcp]` = `https://judge.kronzter.dev/mcp` on `bench402.eth`, wait for confirmation, and read back independently. Leave `agent-endpoint[http]` (`https://bench402.kronzter.dev/health`) unchanged.
4. From a second network with a clean environment and no MCP URL configured:
   - Run `npm --prefix server run ens:connect -- bench402.eth` and confirm it prints `codex mcp add bench402 --url 'https://judge.kronzter.dev/mcp'`.
   - Using that resolved URL, perform `initialize`, `notifications/initialized`, `tools/list`, and `get_recorded_evidence` over Streamable HTTP MCP, carrying `Mcp-Session-Id` across requests and **omitting `Mcp-Session-Id` from published evidence**.
   - Record the current MCP handshake separately from the historical Session 7 paid FAIL, repair, paid PASS, and third-purchase simulation (`count = 2` in [P2 M5 replay](../../evidence/p2/5/README.md) and [P1 M4 counts](../../evidence/p1/4/README.md)).

---

## Task 3 Operator Steps — Status-Only ENSv2 Key Drill (`hil.status`)

1. **Precheck:** Resolve `bench402.eth` on Sepolia, confirm resolver `0x12216957D95e3Cc6d7ef902b7db5553406A07A84`, admin `0x36b7c556c584d65bd44ae57656b64b68bb88e2cf`, and read current explicit Tachi receiving address for coin type `3561179209` (expected `0x588311914d94e9dbef6e4d63961899ac8804dd37`).
2. **Generate & fund fresh status key:** Create a fresh Sepolia EOA outside the repo (stored in a `chmod 600` key file, never in git, browser, logs, or prompts) and fund it with Sepolia ETH for one `setText` transaction.
3. **Grant scoped `hil.status` permission:** From the resolver admin wallet (`0x36b7c556...`), call `grantSetterRoles(data, statusKeyAddress)` on `0x12216957D95e3Cc6d7ef902b7db5553406A07A84`, where:
   - `data = encodeFunctionData({ abi, functionName: 'setText', args: [toHex(packetToBytes('bench402.eth')), 'hil.status', ''] })`
   - Wait for confirmation and record the grant tx hash and scope (`ROLE_SET_TEXT` `0x10` scoped to key `hil.status`).
4. **Publish `hil.status` from fresh key:** From the fresh status key, simulate and send `setText(packetToBytes('bench402.eth'), 'hil.status', '<ISO-UTC> recorded-evidence-only; live judge offline drill')`. Confirm the tx and read back `hil.status` through ENS Universal Resolver.
5. **Simulate unauthorized `setAddress` from fresh key:** Against `0x12216957D95e3Cc6d7ef902b7db5553406A07A84`, simulate `setAddress(packetToBytes('bench402.eth'), 3561179209n, anotherValidAddress)` with `account: statusKeyAddress`.
   - Require the revert to decode to `EACUnauthorizedAccountRoles(uint256 resource, uint256 roleBitmap, address account)` (`roleBitmap = 1`, `account = statusKeyAddress`).
   - Save the decoded simulation output in `evidence/p2/ens-integrations/` labeled clearly as a **simulation**.
   - Re-read `getEnsAddress({ name: 'bench402.eth', coinType: 3561179209n, strict: true })` and confirm the original payout address `0x588311914d94e9dbef6e4d63961899ac8804dd37` is unchanged.

---

## Verification & Push Gate

After completing Tasks 1–3 live:

```bash
npm --prefix server run check
npm --prefix server test -- --test-concurrency=4
```

Record all transaction hashes, explorer links, readbacks, decoded simulation output, AI assistance, and human verification in [evidence/p2/ens-integrations/README.md](../../evidence/p2/ens-integrations/README.md), update [DECISIONS_P2.md](../../DECISIONS_P2.md) and [TRACKER_P2.md](../../TRACKER_P2.md), and only push to `origin/main` after all three live proofs pass.
