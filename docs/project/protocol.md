# The Bench402 purchase protocol

A hardware test joins three identities through its whole lifecycle, the buyer’s job ID, the admitted firmware image digest, and the onchain reservation. This document explains how the implementation keeps them aligned.

[Overview](../../README.md) · [Whitepaper](../../whitepaper.md) · [Tachi](tachi.md) · [Hardware](hardware-testing.md)

## From request to result

```mermaid
sequenceDiagram
    participant A as Coding agent
    participant B as Buyer toolkit
    participant L as Lab service
    participant G as Tachi SessionGuard
    participant R as Bench runner
    participant W as Settlement worker
    A->>B: resolve_lab and get_session
    B->>B: Resolve ENS and validate profile
    A->>B: precheck_firmware with diff
    B->>L: Controlled build admission
    L-->>B: Build ID and image digest
    A->>B: run_on_hardware with build ID
    B->>L: Request bound job
    L-->>B: HTTP 402 quote
    B->>B: Validate all purchase terms
    B->>G: Reserve and wait for commitment
    B->>L: Submit original job and payment proof
    L->>G: Verify reservation against stored quote
    L->>R: Execute authorized job
    R-->>L: Capture and classified record
    L-->>W: Persisted bound result
    alt Valid PASS or FAIL
        W->>G: Settle with frozen evidence hash
    else Confirmed infrastructure failure
        W->>G: Refund with reason hash
    end
    B-->>A: Measurement and reconciled payment state
```

The diagram begins after operator configuration. The public judge service separately allocates a sponsored session, funded by the buyer wallet, subject to configured capacity and readiness checks.

## The quote and reservation

The quote binds a quote ID, buyer session, buyer address, job ID hash, firmware hash, recipe ID, parameter hash, amount, expiry and payee. The guard hashes its versioned tuple with the chain ID and guard address using ABI encoding. Domain binding prevents the same hash from representing terms for another guard or chain.

The buyer checks the service identity, network, token, guard, payee, amount, recipe, parameters and firmware before reserving. The lab authenticates the purchase by comparing the committed event and stored guard state with its own persisted issued quote. Reservation hashes establish field consistency. Issued-quote lookup and dispatch checks establish the lab’s authorization to execute that request.

| Boundary | Check |
| --- | --- |
| Source → build | Pinned base, bounded diff policy, successful build, admitted digest |
| Quote → payment | Buyer validation against resolved profile and original job |
| Payment → dispatch | Committed receipt, current lease, stored quote and matching event terms |
| Execution → evidence | Expected boards, job, parameters and actual flashed digest |
| Evidence → settlement | Frozen bytes and hash, authorized lab call, committed terminal receipt |

Implementation references are [quote validation](../../server/src/quotes.ts), [lab authorization](../../server/src/lab-service.ts), [buyer operations](../../server/src/buyer.ts) and the [guard](../../contracts/src/SessionGuard.sol).

## Reservation lifecycle

```mermaid
stateDiagram-v2
    [*] --> Reserved: Buyer commits reservation
    Reserved --> Settled: Lab records PASS or FAIL before deadline
    Reserved --> Refunded: Lab refunds confirmed failure
    Reserved --> TimedOut: Buyer claims at or after deadline
    Settled --> [*]
    Refunded --> [*]
    TimedOut --> [*]
```

Each reservation consumes one run slot. Refund and timeout return the reserved 20,000 units directly to the buyer. The session’s unreserved balance remains separate. Session close returns that balance once every live reservation has terminated.

The deployed lease is 240 seconds. Settlement is permitted strictly before its deadline. Timeout is permitted at the deadline and thereafter. Chain time defines the boundary. A valid hardware finding can be available while its settlement is still pending, so the console tracks measurement and payment status separately.

## Concurrency and retries

The lab serializes the bench slot in its service, and the runner holds a host lock. Job intents exist before execution. Replaying a matching job ID uses its existing state. Reusing an ID with different parameters is rejected. A busy bench produces a busy state before a new physical execution.

Each signer has a single-writer lock and durable operation files. The signed operation’s identity is recorded before broadcast. An uncertain network response requires reconciling that transaction’s status. Starting a replacement purchase during this uncertainty risks buying duplicate work, so the buyer preserves and resumes its original job.

Use `get_session` to observe progress. If a hardware call needs resumption, supply the same job ID and build ID. `check_run_cap` simulates the third reservation after two runs. `close_session` and `claim_timeout` act on the existing sponsored session. [Public tool schemas](../../shared/mcp-tools.ts)

## Evidence binding

The frozen measurement includes the approved image SHA-256, optional controlled-build reference, reservation reference and validated bench record. Serialization is indented UTF-8 JSON with a trailing newline. The evidence hash is Keccak-256 over those exact bytes. Changing whitespace changes this hash.

The guard emits the hash with `RunSettled`. A refund instead binds a frozen reason and diagnostics through its reason hash. The lab’s archived scanner logs support re-decoding the measurement. This makes the record inspectable while leaving physical provenance dependent on the lab. [Evidence serialization](../../server/src/evidence-hash.ts)

## Recorded checks

| Scenario | Result and environment |
| --- | --- |
| Paid FAIL → repair → paid PASS | Session 7, physical ESP32s and Tachi Signet |
| Third reservation | Guard simulation reverted; host count remained two |
| Scanner unavailable after reserve | Session 9, confirmed refund on Tachi Signet |
| Abandoned reservation | Session 8, early claim refused and post-expiry claim committed on Signet |
| Duplicate paid request | M3 replay produced one physical execution and one settlement |
| Crash and uncertain-operation recovery | Local client/service tests and Anvil checks |

[Paid pair and drills](../../evidence/p2/5/README.md) · [Hardware count](../../evidence/p1/4/count-after-close.json) · [Duplicate drill](../../evidence/p2/3/README.md) · [Local recovery evidence](../../evidence/p2/2/README.md) · [Foundry/Anvil](../../evidence/p1/5/README.md)
