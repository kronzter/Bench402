# Local session guard and TestUSD

Run from `contracts/` with Foundry 1.7.1 and solc 0.8.30:

```sh
forge fmt --check
forge lint
forge test --fuzz-runs 512
forge inspect TestUSD storage-layout --json
forge inspect SessionGuard storage-layout --json
python3 script/export-artifacts.py
```

The exporter forces a build to avoid stale cached storage layouts. Commit only
`artifacts/`, sources, tests and scripts; `out/` and `cache/` stay ignored. Artifacts
contain `.abi`, creation `.bytecode`, `.deployedBytecode` and `.immutableReferences`.
Runtime templates contain zero placeholders for immutable values. Compare actual
deployed code after filling those references with constructor values.

`TestUSD(address lab)` has six decimals and lab-only `mint(address,uint256)`.
Approvals consume finite allowances; `uint256.max` is rejected. The client should
approve exactly 60,000 atomic units for the expected guard.

`SessionGuard(address token,address lab,uint64 leaseDuration)` uses an immutable
payee, 60,000-unit session budget, 20,000-unit price, recipe ID 1 (`ble.adv`) and a
two-reservation cap. `openSession(uint64 expiresAt)` transfers the budget into
escrow. Sessions are owned by their opening caller.

`reserve(Quote)` takes the tuple in this exact order:

```text
bytes32 quoteId, uint256 sessionId, address buyer, bytes32 jobId,
bytes32 firmwareHash, uint8 recipeId, bytes32 paramsHash, uint128 amount,
uint64 expiresAt, address payee
```

`hashQuote` hashes `abi.encode(QUOTE_TYPEHASH, chainId, guard, quote)`; its
versioned type string and a reproducible cast encoding vector are in
`artifacts/quote-vector.json`. This binds terms without authenticating the server:
the lab must compare the committed event/hash with its persisted issued quote
before touching hardware. An arbitrary buyer can reserve its own session funds,
but that does not authorize a hardware job. Scheduling enforces the single bench
slot outside this guard. No signatures or keys enter these functions.

Only the lab calls `settle(runId,outcome,evidenceHash)` (Pass=1, Fail=2) or
`refund(runId,reasonHash)`. Both valid outcomes pay 20,000 to the lab. Refunds and
buyer `claimTimeout(runId)` return reserved funds directly to the buyer and still
consume the reservation cap. Timeout is valid at `timestamp >= leaseDeadline`;
settlement requires `timestamp < leaseDeadline`. Each reservation has one terminal
state. `closeSession(sessionId)` returns unused budget only when no live
reservation exists, including after session expiry.

`sessions(id)` returns buyer, available, expiresAt, runCount, liveReservations,
closed. `runs(id)` returns sessionId, quoteHash, jobId, firmwareHash, paramsHash,
leaseDeadline, status. Status: None=0, Reserved=1, Settled=2, Refunded=3, TimedOut=4.

For gas reproduction start a fresh local Anvil in another terminal, then run:

```sh
anvil --silent --port 18545 --hardfork cancun --chain-id 31337
python3 script/measure-local.py
```

`evidence/deployment-gas.json` records local receipts. TestUSD used 424,828 gas;
the guard used 1,386,043 gas and requires compaction before a Signet deployment
under its documented 1,000,000 cap. All results here are `LOCAL_PASS`; no Signet or
hardware result is claimed. AI implementation/verification; human review pending.
