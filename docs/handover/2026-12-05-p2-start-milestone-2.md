# P2 handoff: start milestone 2 before completing live 1B

2026-12-05. User-directed order: **finish P2 milestone 2 locally, then provision and close live 1B, then join milestone 3**. Milestone 2 does not depend on an ENS name, public hosting, wallet credentials or testnet funding. This handoff prepares that work; it does not claim milestone 2 is implemented.

## Starting state

- Branch: `feat/p2-milestone-1b`; implementation/evidence handoff revision: `1ec8810`. The functional 1B source was tested at `1cf1aa5`.
- 1B is `LOCAL_PASS`, with [local evidence](../../evidence/p2/1b/README.md): 20 server tests, 25 Foundry tests including 512 cases per fuzz test, and the TypeScript Anvil payment exercise. No live ENS discovery or committed Signet mint has been demonstrated.
- P1 reports its hardware milestone 2 complete. Read the [P1 milestone 2 handoff](2026-12-05-p1-to-p2-after-m2.md) and [hardware evidence](../../evidence/p1/2/README.md). P2's daemon/consumer integration remains `TODO` in [TRACKER_P2.md](../../TRACKER_P2.md).
- Keep the [Gate 0 CLI](../../scripts/mock-bench.sh), [bench v1 schema](../../schema/bench-v1.schema.json), fixtures and P1 runner unchanged unless a shared change is explicitly agreed.
- Read repository instructions and the installed manifest/lockfile before implementation. Put P2 TypeScript code/tests in `server/` and commit changes in focused, meaningful units.

## Four operator items pending until after milestone 2

| Item | Still required | Status / when |
|---|---|---|
| 1. Sepolia ENS setup | Actual registered ENSv2 name, public owner address, Sepolia ETH for gas and accepted registration MockUSDC; configured resolver/setter roles. | **PENDING — operator will provision after milestone 2.** |
| 2. Buyer and lab Signet wallets | Two distinct effective x-only public keys and corresponding EVM addresses; committed spendable, unlocked VTXOs for both identities. The existing preflight requires at least 2,000 spendable sats each; each write estimates its actual gas. | **PENDING — operator will provision after milestone 2.** |
| 3. Public HTTPS endpoint | Stable public URL reaching the local API, using the intended tunnel approach; check from an independent network. Tunnel account/client/hostname setup remains unprovisioned. | **PENDING — operator will provision after milestone 2.** |
| 4. Local signer configuration | Operator-controlled `SEPOLIA_SIGNER_FILE`, `SEPOLIA_RPC_URL`, `TACHI_SIGNER_FILE` and public `TACHI_EXPECTED_SENDER`. Keys and credentials stay local, outside chat, Git and public API responses. | **PENDING — operator will configure after milestone 2.** |

Do not request these items as prerequisites for local milestone 2 development. The [1B provisioning runbook](2026-12-05-p2-1b-provisioning.md) remains the resume procedure afterward. Public wallet addresses identify recipients; they do not authorize signing. Independent human verification of public discovery and the committed write is also outstanding and belongs to live 1B closeout.

## P2 milestone 2 work

1. Build a local daemon-to-runner subprocess adapter against the mock first. Invoke a configured executable and argument list without shell interpolation. Bound runtime/output and treat a timeout or malformed output as uncertainty, never a valid paid measurement.
2. Parse health and run records against the locked schema. Match the run to the requested job ID, recipe, expected name and admitted image digest. Preserve `source: fixture` versus `source: hardware` in stored/displayed evidence. Synthetic mock hashes must not be presented as digests of real approved binaries.
3. Handle measured `PASS` and `FAIL` separately from `INFRA_ERROR`; `BUSY` means no job ran and must not count as an execution. Bad arguments, admission rejection, subprocess failure and invalid JSON need explicit handling, rather than interpreting any exit zero as a successful measurement.
4. Persist the intended job before dispatch. Reuse its ID on retries; reconcile interrupted dispatch rather than creating a fresh job that could flash twice. Respect P1's existing single-bench lock and duplicate-job behavior. Do not run concurrent physical jobs.
5. Replay P1's real health, FAIL, PASS, BUSY and disconnect outputs through the same parser. Confirm the exact admitted-file boundary and compare against [approved images](../../firmware/approved/README.md) / [approved digest list](../../firmware/runner/approved.json).
6. Verify the adapter locally, record copyable commands, observed results, source revision and limitations under `evidence/p2/2/`, then update the P2 tracker. Label replay as local replay of existing hardware evidence; a new hardware claim requires a new physical run and human verification.

This is the unpaid local integration. Keep ENS/Signet signer operations out of its tests. Live 402 purchases, reservation authorization, settlement/refund transactions, buyer MCP and the public console stay in their assigned later milestones. Do not enable public paid hardware dispatch based only on local adapter success.

## Inputs and commands

From repository root, fixture-only commands (no boards or credentials):

```sh
scripts/mock-bench.sh health
scripts/mock-bench.sh run --job p2-m2-buggy-01 --recipe ble.adv --image buggy.bin --expected-name LabSensor
scripts/mock-bench.sh run --job p2-m2-fixed-01 --recipe ble.adv --image fixed.bin --expected-name LabSensor
```

Real runner commands, **only on the configured bench host with the correct Python environment and physical authorization**:

```sh
python firmware/runner/bench.py health
python firmware/runner/bench.py run --job p2-m2-buggy-01 --recipe ble.adv --image firmware/approved/buggy.bin --expected-name LabSensor
```

P1's final reference pair is `evidence/p1/2/jobs/p1-m2-buggy-03/result.json` and `evidence/p1/2/jobs/p1-m2-fixed-03/result.json`. BUSY is `evidence/p1/2/cli/07-busy-run.out`; disconnect records are under `evidence/p1/2/jobs/p1-m2-b-out-01/` and `p1-m2-b-pulled-02/`. The P1 handoff lists health outputs and measured timings: about 45 seconds for a job and 1.5 seconds for health.

Review D-P1-006/007 during implementation and acknowledge them after checking producer outputs against the consumer: exit 0 means a record, exit 2 means rejection with empty stdout, exit 1 means runner bug. Read `outcome` for measurement classification. Use the schema's full job-ID length range with generated lowercase IDs safe on Windows; avoid reserved filenames and case-only distinctions. D-P1-009 is a deferred empty-payload schema proposal, not permission to change bench v1. D-P1-005 remains unaccepted under explicit AGENTS rule 7.

## Resume live work after milestone 2

Provision the four items above, finish the independent ENS and Signet proofs in 1B, and record human checker/time before setting `LIVE_TESTNET`. Then begin milestone 3's committed-reservation → verified physical run → settlement/refund integration. The local guard currently exceeds Signet's deployment gas cap; compaction/retesting is another prerequisite for milestone 3, independent of operator credentials.

Decision: [D-P2-006](../../DECISIONS_P2.md#d-p2-006--milestone-2-before-live-1b-provisioning). AI assistance: Codex prepared this handoff. No new hardware or live-network verification was performed for this documentation change.
