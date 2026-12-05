# P2 1B operator provisioning and resume

Implementation is local-tested; 1B is **open** until ENS discovery and the committed Signet mint are independently observed. No live name, endpoint, token address or transaction has been provisioned by this change. Do these steps after reviewing the code. Keep private keys, seeds and RPC credentials out of chat, Git, screenshots and evidence. Provide only public identities and transaction references to the team.

User-directed order: complete P2 milestone 2 locally first. The four operator setup items remain pending until afterward; use the [milestone 2 handoff](2026-12-05-p2-start-milestone-2.md) to proceed without them. This runbook resumes live 1B after milestone 2.

## What you need to provision

| Supply | Exact requirement |
|---|---|
| Sepolia signer | Locally controlled signer with Sepolia ETH for registration/publication gas. Store the private key in a permissions-restricted local file, not in an argument or committed environment file. Publisher expects a `0x` hex key file through `SEPOLIA_SIGNER_FILE`. |
| Registered ENSv2 name | Register an available parent you control on Sepolia. Use `esp32-ble.hil402.eth` only if you control `hil402.eth`; otherwise use your actual registered parent directly. Record its owner, registration transaction and resolver. |
| ENS registration currency | From the current [deployment table](https://docs.ens.domains/learn/deployments/) and [ETH Registrar guide](https://docs.ens.domains/ensv2/eth-registrar/), select Sepolia, check availability and quoted price, mint its registration MockUSDC, approve only the quoted amount to the registrar, and perform commit/reveal. Observe the live commitment minimum/maximum age. Configure the name's Permissioned Resolver and setter roles for your signer. Do not reuse mainnet addresses or synthetic fixture addresses. |
| Public HTTPS hosting | Run the status service on a host or persistent tunnel with a stable HTTPS URL ending `/health`. A second network/client must reach it. No wallet is needed by this service. |
| Buyer and lab Tachi identities | Two distinct locally controlled Signet wallets with their effective x-only public keys and SDK-derived EVM addresses. For a Taproot wallet, use its actual tweaked BIP-86 signing key that owns VTXOs, rather than an untweaked derivation key. |
| Signet gas | Deposit test sats using the [Tachi deposit tutorial](https://docs.tachibtc.com/tutorial/). Wait for the deposit's committed spendable VTXOs for **both** identities. Bitcoin funding alone does not prove ledger spendability; vault-locked VTXOs cannot fund these writes. Start with at least 2,000 spendable sats per identity; each write checks its actual gas estimate. |
| Local lab signer | A restricted local file containing the effective 32-byte key as hex, referenced only by `TACHI_SIGNER_FILE`. Set `TACHI_EXPECTED_SENDER` to the independently checked public lab EVM address. Never send the key to an agent. |
| Human check | Record who independently reproduced name resolution, endpoint response, committed receipt and balance effect, and when (UTC). |

Current direct sources: [ENS application guide](https://docs.ens.domains/ensv2/tutorial-app-developers/), [ENSv2 readiness](https://docs.ens.domains/web/ensv2-readiness/), [Tachi EVM guide](https://docs.tachibtc.com/evm/). Check the live deployment/registration information again when provisioning; addresses and fees can change. No registration or deposit write is automated here.

## Reproduce local checks first

From repository root, Node 22+, Python with jsonschema and Foundry installed:

```sh
PYTHONPATH=firmware/runner python3 firmware/runner/verify_1a.py evidence/p1/1a/bench-fail.json evidence/p1/1a/bench-pass.json
cd server
npm ci
npm run check
npm test
npm run test:anvil
cd ../contracts
forge fmt --check
forge lint
forge test --fuzz-runs 512
```

`test:anvil` starts and stops a fresh Anvil itself on localhost:18546, Cancun/chain 31337, using unlocked fixture accounts. Keep that port free. It verifies two settlements, the third quote's `RunCapExceeded` **simulation** refusal, refund, timeout and exact final balances. This is local evidence, with no Signet signing keys. Export artifacts from the root with `python3 contracts/script/export-artifacts.py` after any contract change.

The guard's measured local deployment is 1,386,043 gas, over Signet's 1,000,000 limit. It is deliberately Anvil-only in 1B. Compact and retest it before milestone 3. TestUSD's measured local deployment is 424,828 gas; its live deployment is still estimated and capped separately.

## Host and publish discovery

From `server/`, start the service in a process with no signer configuration. Set `HOST=0.0.0.0` only when required by your HTTPS reverse proxy/tunnel; default is loopback.

```sh
npm start
```

Check the public HTTPS `/health` from another network. It must return service `bench402`, bench ID `bench402-01`, recipe `ble.adv`, and `hardwareDispatchAvailable: false`. Do not publish until this works.

Set the public variables `LAB_NAME`, `LAB_HEALTH_URL`, `LAB_EVM_ADDRESS` and your local `SEPOLIA_RPC_URL`/`SEPOLIA_SIGNER_FILE` outside transcripts. Then, from `server/`:

```sh
npm run ens:publish -- "$LAB_NAME" "$LAB_HEALTH_URL" "$LAB_EVM_ADDRESS"
npm run ens:resolve -- "$LAB_NAME"
```

Publisher simulates current resolver permissions/interface, writes one multicall, waits for success, then reads back through a fresh client and compares endpoint/payee. It supports ENSv2 Permissioned Resolver setters; migrate/configure a v1 or mirror resolver first. The reader fails closed if `hasAddr` cannot establish an explicit Tachi record. The custom `agent-endpoint[http]` and JSON `agent-context` are an owner-managed demo profile, documented in D-P2-003; no ENSIP-32 compliance claim.

On an independent machine with a fresh checkout and `npm ci`, run from `server/` using only the name and read-only Sepolia network access:

```sh
env -i PATH="$PATH" SEPOLIA_RPC_URL="$SEPOLIA_RPC_URL" npm run ens:resolve -- "$LAB_NAME"
```

No configured lab URL, publisher file, signer or cached record is used. Save UTC time, source revision, actual name/owner, publication hashes, resolver output and response under `evidence/p2/1b/sepolia/`. Keep RPC credentials out of captured commands.

## Deploy and mint on Signet

From `server/`, using the **public** effective x-only keys:

```sh
npm run signet:preflight -- "$BUYER_XONLY_PUBLIC_KEY" "$LAB_XONLY_PUBLIC_KEY"
```

This checks `tachi-signet-1`, EVM chain ID 1413695561, derived EVM addresses and spendable VTXOs. Check both displayed identities against the wallets before continuing. The deployment token's immutable minter is the verified lab signer.

Use a durable local filesystem for the operation journal. Default is ignored `server/.operations/`; for `TACHI_OPERATIONS_DIR`, its parent must already exist. One shared journal root must serve every process using the same signer; do not bypass locks with a different directory. Then:

```sh
npm run signet:deploy
```

The command prints the persisted operation ID/hash before broadcasting, estimates gas, checks funds, waits for a committed successful receipt and checks deployed code/address. Keep the contract address from the completed result. Refreshing VTXOs is automatic on the next command.

```sh
npm run signet:mint -- "$TESTUSD_CONTRACT" "$BUYER_EVM_ADDRESS"
```

This reads `before`, mints **60,000 atomic units** (0.06 TestUSD), then independently reads decimals, `after`, committed transaction and the exact matching mint event. It writes a public proof into `.operations/<operationId>.complete.json`. Copy **only** deploy/mint completion JSON to `evidence/p2/1b/signet/`. Do not copy intent, signed journal or lock files. Preserve the before/after observations and receipt before any later transfer.

The wallet-free reproduction command takes that public mint proof:

```sh
npm run signet:verify -- ../evidence/p2/1b/signet/mint-proof.json
```

The standalone verifier checks current balance. Later transfers can make the original exact increase no longer reproducible; preserve the original dated successful proof and receipt. Do not remint to restore a historical balance delta.

If any write times out or loses its response, **do not run another deployment/mint**. Use the original signed journal:

```sh
npm run signet:reconcile -- .operations/<operationId>.signed.json
```

Reconciliation reads only; it never signs or rebroadcasts. Pending, failed or unknown writes stay open and block new writes. After a process crash a lock may remain: inspect its operation/hash with read-only queries before removing the lock. A pre-signing failed intent has no transaction hash; a human must confirm it never reached signed publication before retiring it. No automatic retirement or retry is implemented.

## Close 1B only after live proof

Rerun local checks after the final functional edit. Independently resolve the real name and fetch its endpoint; reread the original mint receipt and committed state while the original balance effect is still observable. Record human checker/time, transaction explorer links, actual addresses/name and tested revision. Replace pending notes in `evidence/p2/1b/`, then set both 1B tracker rows to `LIVE_TESTNET` and finish the outgoing handoff. Nothing in these commands touches P1's boards.

AI assistance: Codex implemented, tested and reviewed this local slice. Human review of new network claims remains pending.
