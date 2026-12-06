# P2 ENS Integrations Evidence Index (`LOCAL_PASS`; Live Writes & Cloudflare MCP Pending)

**Date:** 2026-12-06  
**Plan:** [2026-12-06-ens-integrations.md](../../../docs/superpowers/plans/2026-12-06-ens-integrations.md)  
**Decision:** [D-P2-018](../../../DECISIONS_P2.md#d-p2-018--additive-ens-receipt-verification-mcp-discovery-cli-and-status-only-key-runbook)  
**Operator Runbook & Handover:** [2026-12-06-ens-integrations-runbook.md](../../../docs/handover/2026-12-06-ens-integrations-runbook.md)  
**Implementation commits:** `b6d4c4b` (`ens:verify-receipt`), `e535d41` (`ens:connect` + README), `44a7dfa` (operator runbook)

---

## Provenance Summary

| Artifact / Check | Provenance | Status | Notes |
| :--- | :--- | :--- | :--- |
| `ens:verify-receipt` (`server/src/ens-verify-receipt.ts`) & tests | `LOCAL_PASS` | Complete | Unit tests validate Session 7 Run 4 FAIL receipt against `guard-deploy-proof.json` and reject mismatched `evidenceHash` |
| `ens:connect` (`server/src/ens-connect.ts`) & tests | `LOCAL_PASS` | Complete | Unit tests enforce Sepolia, `agent-endpoint[mcp]`, credential-free HTTPS `/mcp`, no query/fragment, shell-safe output |
| Sepolia ENS read-only probe ([live-probe.json](live-probe.json)) | `LIVE_TESTNET` (read-only) | Complete | Both `bench402.eth` and `r-0004.bench402.eth` resolve to `0x12216957D95e3Cc6d7ef902b7db5553406A07A84`; `hil.receipt`, `agent-endpoint[mcp]`, and `hil.status` are currently `null`; payout (`coinType=3561179209`) is `0x588311914d94e9dbef6e4d63961899ac8804dd37` |
| Signet Run 4 `verifyGuardTx` read-only check ([live-probe.json](live-probe.json)) | `LIVE_TESTNET` (read-only) | Complete | `340afb56…` on `0xef65be3595288ea84e261c83da91c860bc411094` is `committed` (`status: 1`, `RunSettled(runId="4", outcome=2, evidenceHash="0x8ed0fc…")`) |
| Historical Session 7 hardware run & count | `LIVE_HARDWARE + LIVE_TESTNET` (historical) | Referenced | [P2 M5 replay](../5/README.md) (`session-7-paid-fail.json`, `session-7-paid-pass.json`, `session-7-cap-simulation.json`) and [P1 M4 counts](../../p1/4/README.md) (`count = 2`); zero new bench runs executed |
| Sepolia `hil.receipt` write & live `ens:verify-receipt` | `LIVE_TESTNET` (write) | **Blocked / Pending** | Requires resolver admin wallet (`0x36b7c556…`) |
| Cloudflare `judge.kronzter.dev/mcp` + `agent-endpoint[mcp]` write + 2nd-network MCP handshake | `LIVE_TESTNET` + HTTPS | **Blocked / Pending** | `https://judge.kronzter.dev/mcp` and `https://bench402.kronzter.dev/health` returned HTTP `530`; requires P1 tunnel/judge restart (`JUDGE_MAX_SPONSORED_SESSIONS=0`) and resolver admin write |
| Status-only key grant (`hil.status`) + `setAddress` authorization simulation | `LIVE_TESTNET` + simulation | **Blocked / Pending** | Requires resolver admin wallet (`0x36b7c556…`) and a fresh funded Sepolia status key |

---

## Verified Commands & Observed Results (`2026-12-06`)

- `npm --prefix server run check` → exit `0` (`tsc --noEmit`).
- `npm --prefix server test -- --test-concurrency=4` → exit `0` (`86` passed, `0` failed across all `19` test files, including `5` in `ens-verify-receipt.test.ts` and `3` in `ens-connect.test.ts`; note default unconstrained parallel `node --test` caused CPU contention on two pre-existing timing-sensitive child-process tests in `bench-jobs.test.ts` and `bench-runner.test.ts`).
- Live read-only Sepolia fail-closed CLI checks (`2026-12-06T14:28Z`):
  - `npm --prefix server run ens:verify-receipt -- r-0004.bench402.eth` → exit `1`: `ENS receipt verification failed: Missing hil.receipt text record for r-0004.bench402.eth`
  - `npm --prefix server run ens:connect -- bench402.eth` → exit `1`: `ENS MCP discovery failed: Missing agent-endpoint[mcp] text record for bench402.eth`
- Live deployed `PermissionedResolver` (`0x12216957D95e3Cc6d7ef902b7db5553406A07A84`, EIP-1967 impl `0x115eb53f0c60696633855f90b138178fb40b2b2c`) inspection:
  - Confirmed selectors from Sepolia transactions [`0x7a3b0a32…`](https://sepolia.etherscan.io/tx/0x7a3b0a328bedb2a6094f9c2ae4347579c87f450796ecde757659e77f98d08883), [`0x6ec68e21…`](https://sepolia.etherscan.io/tx/0x6ec68e218cb7ff2caa87080c3d7cc252444a9640b893e663dbcb109af91a93ca), [`0xee34fd74…`](https://sepolia.etherscan.io/tx/0xee34fd74b299a9847446714f566829bcb4a50b6c9883a91aae693df728a3ab68): `grantSetterRoles(bytes,address)` (`0xccd3eaff`), `setText(bytes,string,string)` (`0xc7279f88`), `setAddress(bytes,uint256,bytes)` (`0xb4436dde`).
  - Confirmed `EACUnauthorizedAccountRoles(uint256,uint256,address)` (`0x4b27a133`) revert when simulating `setText(..., "hil.receipt", ...)` from `0x141c4D64A4eeCb1a1780B24b184EFf748aC36D6d` (scoped only to `agent-endpoint[http]`, `agent-context`, and `coinType=3561179209`).

---

## AI Assistance & Human Verification

- **AI assistance:** Antigravity agent implemented `ens:verify-receipt`, `ens:connect`, unit tests, live read-only probes, operator runbook, and this evidence index using TDD.
- **Human verification:** Pending operator/human execution of the live Sepolia writes (`hil.receipt`, `agent-endpoint[mcp]`, `grantSetterRoles` + `hil.status`), Cloudflare `judge.kronzter.dev/mcp` offline handshake, `setAddress` authorization-rejection simulation from the fresh status key, and final push check.
