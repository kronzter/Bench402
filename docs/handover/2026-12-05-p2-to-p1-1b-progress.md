# P2 → P1: 1B local implementation, live closure pending

2026-12-05. This is a progress handoff, not the completed after-1B handoff. Tested source `1cf1aa5`; [evidence](../../evidence/p2/1b/README.md) and [operator provisioning/resume](2026-12-05-p2-1b-provisioning.md). 1B remains LOCAL_PASS with live prerequisites open.

Delivered: read-only status HTTP service; Sepolia ENSv2 publisher and independent name-only reader; six-decimal TestUSD and Signet preflight/deploy/mint/verify/reconcile CLIs; local session guard and TypeScript Anvil payment exercise. Real name, public endpoint, Signet contract and write are **not provisioned**. No synthetic address substitutes for those missing facts.

Local proof: 20 server tests; typecheck; 25 Foundry tests with 512 cases for each fuzz test; format/lint; cast/Solidity/TypeScript quote encoding vector; Anvil open/reserve/settle, third distinct quote simulation refusal, refund, timeout and exact balances. Guard deployment is over Signet's cap and must be compacted before milestone 3. P1 can replay all local checks without wallets or boards. Once provisioned, P1 can run `npm run ens:resolve -- "$LAB_NAME"` and `npm run signet:verify -- <public-mint-proof.json>` from `server/` without a signer.

P1 1A accepted by local replay of hardware captures at source `d2e160a`, preserving P1's phone-scanner human check. D-P1-001 accepted: Python runner via stable subprocess CLI. D-P1-005 remains unaccepted because explicit AGENTS rule 7 requires disclosure; no shared disclosure policy was silently changed. See D-P2-001..005.

Artifact boundary: pass the **exact admitted binary file path**, register that file's digest, and compare returned `flashedSha256` before settlement. A rebuild is a new artifact even when source is identical. Job IDs use the full schema range, 1–128 characters; on-chain fields contain their hashed encoding, while original IDs remain in local job/quote records. No Gate 0 CLI, schema, fixture or board code changed.

P1's milestone 2 tracker and handoff now report completion. Before joining milestone 3, reproduce/confirm the current runner command, both real CLI outputs, disconnect drill, expected runtime and exact approved image paths/digests. Review D-P1-006/007 exit/admission conventions in that integration; they are not silently adopted by 1B. Supply the exact admitted binaries and keep golden restore available. Single-job bench scheduling remains the private runner/daemon responsibility.

Next, per the user's updated order: start P2 milestone 2 using the [local integration handoff](2026-12-05-p2-start-milestone-2.md). The four provisioning items remain pending until after milestone 2. Then the operator provisions inputs using the runbook; capture independent public discovery and committed Signet mint effect; record human checker/time; replace pending evidence; only then publish the completed after-1B handoff and mark LIVE_TESTNET.

AI assistance: Codex implemented and locally reviewed this slice. Human verification of new network proof remains pending; P1's existing hardware verification is linked unchanged.
