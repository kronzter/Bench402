# bench402 · P2 application and payments

P2 updates this file and owns `contracts/`, `server/`, `app/` and `site/`. Store new integration evidence under `evidence/p2/`. Compare the same ID in the [P1 tracker](TRACKER_P1.md) before a handoff. P2 records completed milestones in the [milestone tracker](TRACKER.md) once the relevant evidence is linked.

| ID | P2 work and exit check | What to check against P1 | State | Evidence |
|---|---|---|---|---|
| 0 | Start from the locked quote and bench fixtures. | Validate runner output against the [bench v1 schema](schema/bench-v1.schema.json). | MOCKED | [Quote](schema/fixtures/402-quote.json) and [mock bench](scripts/mock-bench.sh) |
| 1A | P1 leads the capture work. Continue 1B and local payment development. | Review the real result pair when available. Flag evidence the consumer cannot represent. | — | — |
| 1B | Resolve the registered ENSv2 name from an independent client and reach its endpoint. Make a committed Signet write and read back its effect. While provisioning, exercise the session guard on Anvil. | These checks run independently of P1’s boards. | LOCAL_PASS | Live provisioning pending; [Local evidence and blockers](evidence/p2/1b/README.md); [operator resume](docs/handover/2026-12-05-p2-1b-provisioning.md) |
| 2 | Dispatch from the daemon to the mock and parse both outcomes. Handle BUSY without counting a run and INFRA_ERROR separately from a measured FAIL. | Replay P1’s real CLI outputs through the same parser when available. Compare job ID, recipe, expected name and flashed digest. | LOCAL_PASS | [M2 evidence](evidence/p2/2/README.md): private CLI (`health`, `run`, `status`, `reconcile`), Ajv Draft 2020-12 parser, bounded runner, serialization/crash recovery, and P1 replay (`2db85b7`); public dispatch disabled; [D-P2-007](DECISIONS_P2.md#d-p2-007--private-m2-bench-cli-durable-retryreconciliation-and-p1-exitadmission-contract); [P1 handover](docs/handover/2026-12-05-p2-to-p1-after-m2.md) |
| 3 | Reject mismatched quotes before reserving. Verify the committed reservation before dispatch, settle the physical FAIL, then confirm the separate infrastructure refund. Retry a duplicate request. | Join P1’s evidence to the reservation and receipt by job ID and digest. Confirm one flash for the duplicate request. | TODO | — |
| 4 | Run the buyer repair loop through MCP. Verify two settlements of 20,000 atomic units each and a third distinct reservation refused at the session cap. | Match the repair diff and second digest to P1’s PASS packet. Compare the refusal with P1’s count of two executions. | TODO | — |
| 5 | Rehearse from an external browser with a fresh session. Check the public URL, receipts, balances, refund and timeout drills, then record the demo. | Match the displayed UART, packets and digests to P1’s evidence for those run IDs. | TODO | — |

## Updating a handoff

Update only the P2 state and evidence here. Use the states in the project tracker. A dash in State means the other builder owns that milestone. Record the command, revision, environment and observed result. For live purchases include the job ID, image digest and relevant transaction links. Label local-chain, Sepolia and Signet results individually.

P2 maintains the quote fixture, integration scripts and public documentation. P1 maintains the bench schema, measurement fixtures and mock. Propose changes to those files through P1. For a shared interface change, check a producer example with the actual consumer before recording compatibility.

Record every deviation from the plans or trackers in [DECISIONS_P2.md](DECISIONS_P2.md) before or in the same commit as the change, and link the entry from the affected row. Mark entries that affect P1 `PROPOSED` until P1 acknowledges them. Check [DECISIONS_P1.md](DECISIONS_P1.md) for P1 entries awaiting your acknowledgement; for example, the P1 bench runner is Python ([D-P1-001](DECISIONS_P1.md#d-p1-001--bench-runner-in-python-not-go)), which leaves the bench v1 CLI unchanged. Record both hardware and chain evidence when closing a joined milestone.
