# P2 milestone 1B evidence — local implementation, live checks pending

As of 2026-12-05, the new implementation is **LOCAL_PASS**. 1B is open: there is no registered name, public endpoint, Signet deployment or committed mint proof in this evidence set. No boards were operated by P2.

Tested source: [`1cf1aa585ce2f4e9a73bceb3751d5844a4d02eba`](https://github.com/kronzter/bench402/commit/1cf1aa585ce2f4e9a73bceb3751d5844a4d02eba). Later documentation commits do not change functional code. Source links become remotely accessible after the branch is pushed.

| Claim / environment | UTC / cwd / command | Expected and observed | Artifact / limitation |
|---|---|---|---|
| Local replay of P1 hardware captures | Exact UTC in transcript; root; `PYTHONPATH=firmware/runner python3 firmware/runner/verify_1a.py evidence/p1/1a/bench-fail.json evidence/p1/1a/bench-pass.json` | Schema-valid FAIL/45 and PASS/44 primary packets reproduced; same boards, DUT address, name, recipe/window; exit 0 | [Replay](local/p1-replay.txt), tested base `d059122`; [P1 hardware proof](../../p1/1a/README.md), source `d2e160a`, P1 phone check. Replay is not a new hardware capture. |
| TypeScript / fixture and localhost | 2026-12-05T13:37:45.969102+00:00; `server/`; `npm run check` and `npm test` | Typecheck exit 0; 20 tests passed, 0 failed | [Actual commands/output](local/server-checks.txt). Includes missing records, default-address fallback, unreachable/unrelated endpoint, secret-safe errors, journal exclusion and malformed completion, vector and mint-verifier rejection cases. |
| TypeScript / local Anvil | Same transcript/time; `server/`; `npm run test:anvil` | Two settlements +40000 lab; 20000 remaining returned; third distinct quote simulation `RunCapExceeded`; refund and timeout each +20000 buyer and +40000 on close; final lab40000/buyer140000/escrow0; exit 0 | [Output](local/server-checks.txt). Script starts `anvil --host 127.0.0.1 --port 18546 --chain-id 31337 --hardfork cancun --silent`. All addresses in this output are local fixtures. |
| Foundry / local | Exact UTC in transcript; `contracts/`; `forge fmt --check`, `forge lint`, `forge test --fuzz-runs 512` | Format/lint exit 0; 25 tests passed, two fuzz tests with 512 cases each | [Output](local/foundry-checks.txt). [Layouts/vector](../../../contracts/artifacts/) are generated from tested sources by `python3 contracts/script/export-artifacts.py` at root. |
| Deployment budget / local Anvil | 2026-12-05; `contracts/`; start `anvil --silent --port 18545 --hardfork cancun --chain-id 31337`, then `python3 script/measure-local.py` | TestUSD424828 gas; guard1386043 gas | [Actual receipts](../../../contracts/evidence/deployment-gas.json). Token fits the documented cap locally; guard does not. No Signet compatibility claim from Anvil alone. |
| Sepolia discovery | Not run | Pending registered name, hosted HTTPS endpoint, publication and independent read | [Pending checklist](sepolia/README.md) |
| Signet committed effect | Not run | Pending funded identities, token deployment and committed mint+readback | [Pending checklist](signet/README.md) |

Tool versions: Node25.2.1, npm11.7.0, TypeScript5.9.3, tsx4.23.15, viem2.58.10, Tachi SDK0.3.0, noble/curves2.0.1; Foundry1.7.1 (`4072e487`), solc0.8.30, Cancun, optimizer200; Python3.12.3/jsonschema4.10.3. Manifests and lockfile pin implementation dependencies. Tachi SDK0.3.0 omits `evm_chain_id` from its NodeInfo type; runtime validation uses the observed field and fails closed.

Source: [discovery](https://github.com/kronzter/bench402/blob/1cf1aa585ce2f4e9a73bceb3751d5844a4d02eba/server/src/discovery.ts), [Universal Resolver adapter](https://github.com/kronzter/bench402/blob/1cf1aa585ce2f4e9a73bceb3751d5844a4d02eba/server/src/ens-client.ts), [Signet writer](https://github.com/kronzter/bench402/blob/1cf1aa585ce2f4e9a73bceb3751d5844a4d02eba/server/src/signet-write.ts), [mint verifier](https://github.com/kronzter/bench402/blob/1cf1aa585ce2f4e9a73bceb3751d5844a4d02eba/server/src/signet.ts).

[Provisioning and exact resume commands](../../../docs/handover/2026-12-05-p2-1b-provisioning.md). Scope decisions: D-P2-001..005. Session guard compaction is required before milestone3, independent of 1B's TestUSD write.

AI assistance: Codex wrote, locally tested and reviewed the P2 implementation. Human verification: P1's existing 1A hardware checks are linked; new P2 public/network checks are pending. No eligibility or live-testnet completion claim is made.

[Local review record](local/review.md) · [P1 progress handoff](../../../docs/handover/2026-12-05-p2-to-p1-1b-progress.md).
