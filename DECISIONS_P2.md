# bench402 · P2 decisions and plan deviations

P2 records here every choice that departs from, or settles an open point in, MVP_ACTION_PLAN.md, HIL402_TWO_PERSON_PLAN.md, BUILD_V1.md or a tracker. Add the entry before or in the same commit as the change. P1 keeps the matching log in [DECISIONS_P1.md](DECISIONS_P1.md). If an entry changes what P1 builds or consumes, mark it `PROPOSED` until P1 acknowledges, then `AGREED`. An entry that touches the locked Gate 0 interface needs agreement before adoption (see [TRACKER.md](TRACKER.md)).

Template:

```md
## D-P2-NNN · Short title
- Date / status: YYYY-MM-DD · PROPOSED | AGREED | LOCAL (P2-only, no P1 impact) | SUPERSEDED by D-…
- Plan says: <quote or paraphrase, with file and milestone>
- We do instead: <the decision>
- Why: <reason>
- Impact on P1 / interface: <none, or what changes>
```

## D-P2-001 · Accept Python runner and retain required disclosure
- Date / status: 2026-12-05 · LOCAL (P2 acknowledgement)
- Plan says: Accept D-P1-001 and D-P1-005 during 1B.
- We do instead: Accept D-P1-001 with the locked subprocess CLI. D-P1-005 remains unaccepted because the explicit AGENTS.md rule 7 requires recording AI assistance. Preserve human verification and event submission requirements.
- Why: Runner language does not change the interface; a proposed decision cannot override explicit user instructions.
- Impact on P1 / interface: No interface change. Pass the exact admitted binary file and compare its SHA-256, never a rebuilt equivalent. Job IDs accept the schema's full 1–128-character range.

## D-P2-002 · Development checks before operator provisioning
- Date / status: 2026-12-05 · LOCAL
- Plan says: Provision networks concurrently, then close 1B with independent live evidence.
- We do instead: At the user's request, prepare all code and operator instructions first. Run local correctness checks during development, defer signer-dependent and external checks until provisioning, and leave 1B open.
- Why: No registered name, deployed public endpoint or funded Signet signer has been provided.
- Impact on P1 / interface: None. Local results are not live-network proof.


## D-P2-003 · Owner-published HTTP discovery profile
- Date / status: 2026-12-05 · LOCAL
- Plan says: Publish the served transport and verify a chain-specific payee using ENSIP-11.
- We do instead: Use custom text key `agent-endpoint[http]` for the full HTTPS `/health` URL and JSON `agent-context` for service, stable bench ID, recipe and Tachi chain ID. This is an owner-managed demo profile, not a standardized HTTP endpoint key or account-consent proof. No ENSIP-32 compliance claim is made.
- Why: 1B serves read-only HTTP status, with no MCP service or hardware dispatch. The reader requires the matching status body and Sepolia Universal Resolver; it rejects missing chain addresses instead of accepting a default-chain payee.
- Impact on P1 / interface: None. Record ownership and HTTPS hosting remain trusted. ENS writes use the freshly resolved ENSv2 setter interface; v1/mirror resolvers must be provisioned/migrated by the operator.
- Implementation references: [ENS application guide](https://docs.ens.domains/ensv2/tutorial-app-developers/), [readiness](https://docs.ens.domains/web/ensv2-readiness/), [deployment table](https://docs.ens.domains/learn/deployments/). Installed viem 2.58.10; no resolver address override.

## D-P2-004 · Fixed local session ABI and direct refunds
- Date / status: 2026-12-05 · LOCAL
- Plan says: Exercise the MVP escrow on Anvil during 1B; deploy the guard on Signet in milestone 3.
- We do instead: Fix budget=60000, price=20000, two reserved runs, recipe ID=1. Use domain-separated ABI encoding binding all quote fields; job IDs are hashed UTF-8 identifiers for on-chain storage, with full original IDs retained off-chain. Refund/timeout sends reserved funds directly to the buyer; close returns only available funds and refuses while any reservation is live. Refunded reservations still consume the run cap.
- Why: Small deterministic MVP, no change to the locked runner or quote fixture. Quotes are compute-and-compare terms, not signatures; the lab must match a reservation against its stored server-issued quote before dispatch in milestone 3.
- Impact on P1 / interface: None; exact firmware admission and single bench execution remain outside escrow. Gate 0 fixtures are untouched.
- Limitation: measured local deployment TestUSD=424828 gas, SessionGuard=1386043 gas. Tachi's documented cap is 1000000. The guard is Anvil-only and must be compacted/retested before milestone 3; no guard deployment command targets Signet in 1B.

## D-P2-005 · Local signer journals and explicit network identity
- Date / status: 2026-12-05 · LOCAL
- Plan says: Keep keys local, persist operations before sending, serialize signers, reconcile uncertainty.
- We do instead: Separate signer-file CLIs from public/read-only code. File journals use exclusive atomic publication, file and directory sync, one lock per x-only signer and unresolved-operation blocking. Never automatically rebuild/rebroadcast a lost response. A stale lock requires manual reconciliation before removal.
- Why: One operator process per signer and a local durable filesystem suffice for this slice. No distributed locking claim. Store journals outside public hosting; signed wire bytes are spend authorizations.
- Impact on P1 / interface: None. TestUSD mint verification requires a committed successful original receipt, runtime code, six decimals, exact 60000 balance increase and matching event.
- SDK reference: @tachibtc/tachi-sdk-ts 0.3.0 installed types and [EVM guide](https://docs.tachibtc.com/evm/). Public read of `/tachi_nodeInfo` on 2026-12-05 returned `tachi-signet-1`, active EVM, `evm_chain_id=1413695561`; the pinned SDK's NodeInfo type omits that runtime field, so validate the response explicitly and fail closed if absent.

## D-P2-006 · Milestone 2 before live 1B provisioning
- Date / status: 2026-12-05 · LOCAL (explicit user instruction)
- Plan says: Begin at the first milestone missing real evidence; provision 1B while local work proceeds.
- We do instead: Prepare the P2 milestone 2 handoff now, complete its local runner/daemon integration first, then resume live 1B. The user will supply the four outstanding items afterward: Sepolia ENS setup, funded buyer/lab Signet wallets, stable public HTTPS endpoint and local signer configuration.
- Why: Milestone 2 can use the locked mock interface and P1's existing real output captures without network credentials, hosting or funding. This changes sequencing, not the acceptance criteria.
- Impact on P1 / interface: None. No producer interface or physical workflow changes. P2 milestone 2 remains TODO until implemented and verified; 1B remains LOCAL_PASS until independent live proofs and human verification exist. Complete both before the joined paid milestone 3.

## D-P2-007 · Private M2 bench CLI, durable retry/reconciliation and P1 exit/admission contract
- Date / status: 2026-12-05 · LOCAL (acknowledges D-P1-006 and D-P1-007)
- Plan says: Implement free fixture precheck, single-bench serialization, durable intent/retry handling, bounded subprocess invocation, and replay P1's real outputs.
- We do instead:
  - Expose private CLI `npm run bench -- health | run | status | reconcile` in `server/` backed by `bench-record.ts`, `bench-runner.ts`, `bench-jobs.ts`, and `bench-cli.ts`, using fixture dispatch (`scripts/mock-bench.sh`) while keeping public HTTP `/health` read-only (`hardwareDispatchAvailable: false`).
  - Compile `schema/bench-v1.schema.json` (Draft 2020-12) once via Ajv 8.20.0 (`Ajv2020`, `ajv-formats` 3.0.1) with `strict: true`, `strictTypes: false` (because the locked schema pairs `unevaluatedProperties: false` with `allOf` without a redundant top-level `type`), `coerceTypes: false`, `useDefaults: false`, and `removeAdditional: false`.
  - Validate job IDs (1–128 chars, generated lowercase `p2-m2-<uuid>`, rejecting Windows device names incl. extensions, trailing dots, and case-only collisions), admit only `buggy` / `fixed`, persist immutable intent in `server/.bench-jobs/` (separate from `server/.operations/`) before spawning with `shell: false` and secret-free env, release the attempt slot on valid `BUSY`, preserve unresolved intent on uncertainty/crash until `reconcile --job <id>`, and revalidate stored completions on read.
  - Acknowledge D-P1-006 and D-P1-007 in `DECISIONS_P1.md`; carry forward D-P1-001 (`AGREED`). Keep D-P1-009 deferred (v1 rejects empty `payloadHex`) and D-P1-005 unaccepted under AGENTS rule 7.
- Why: Keeps Gate 0 locked, prevents duplicate flashing or silent classification of uncertain runs, and verifies the exact parser/decoder against both `mock-bench.sh` and P1's captured hardware outputs.
- Impact on P1 / interface: None to the Gate 0 CLI or schema. Updates D-P1-006 and D-P1-007 to `AGREED`.

## D-P2-008 · Compact SessionGuard below Signet's 1,000,000 gas cap
- Date / status: 2026-12-05 · LOCAL (updates D-P2-004 limitation)
- Plan says: Compact `SessionGuard` below Signet's 1,000,000 gas cap before milestone 3 while preserving quote hashing, two-run cap, refunds, timeout boundary and single-session conservation.
- We do instead:
  - Compile `contracts/` with `via_ir = true` and `optimizer_runs = 1` in `contracts/foundry.toml`.
  - Pack each `Session` and `Run` into a single `uint256` storage word (`_sessions` and `_runs`), replace non-zero constructor counter initializations with zero-initialized `_sessionCount`/`_runCount` exposed via `nextSessionId()`/`nextRunId()` (`+ 1`), replace `Status` enum checks with `uint8` constants, bound `leaseDuration <= 365 days` and `session.expiresAt <= type(uint40).max`, drop the dead `InsufficientBudget` branch (unreachable under `runCount < 2` and `available >= PRICE`), make constants and `_usedQuoteIds` private, and keep `RunReserved` event fields on logs rather than duplicating `quoteHash`/`jobId`/`firmwareHash`/`paramsHash` in `Run` storage (`runs(id)` returns `(sessionId, leaseDeadline, status)` while `sessions(id)` keeps its exact 6-field ABI).
  - Update `server/src/anvil-check.ts` to read `leaseDeadline` from `run[1]`, re-export `contracts/artifacts/`, and update `contracts/evidence/deployment-gas.json` (`TestUSD` 365,743 gas; `SessionGuard` 823,088 gas, within 1,000,000 even with a 1.2x estimation buffer).
- Why: Uncompacted `SessionGuard` measured 1,386,043 gas on local Anvil (`D-P2-004`), exceeding Tachi Signet's 1,000,000 transaction gas cap.
- Impact on P1 / interface: None to Gate 0 or P1. Off-chain `Quote` ABI/hashing (`quote-vector.json`) and `sessions(id)` ABI are unchanged; `runs(id)` omits hashes already emitted by `RunReserved`. Live Signet deployment awaits 1B provisioning and milestone 3.

## D-P2-009 · P1 operator provisions the 1B public endpoint via a Cloudflare named tunnel
- Date / status: 2026-12-05 · AGREED (P2 acknowledged 2026-12-06)
- Plan says: P2 owns tunnel and hosting (1B provisioning item 3; P1 milestone 3 plan, decision b). BUILD_V1 names Cloudflare Tunnel.
- We do instead: The P1 operator created named tunnel `bench402` (ID `13dfc410-6c76-41c1-940a-d153afc961d6`) on the operator's `kronzter.dev` zone, with a proxied CNAME `bench402.kronzter.dev` routing only that hostname to the loopback status server on port 4020. It runs on the Windows bench host for all of v1. A move to Linux is deferred until after v1 ([handover](docs/handover/2026-12-05-p1-linux-bench-host.md)).
- Why: Unblocks 1B item 3 without waiting on separate hosting. The status service is read-only and holds no signer.
- Impact on P1 / interface: No change to the runner, schema or Gate 0 CLI. P2 published this hostname as `agent-endpoint[http]` on `bench402.eth` ([Sepolia proof](evidence/p2/1b/sepolia/README.md)). Persistence (service install) and the final host are open. If the bench host moves to Linux, record the serial-port change in DECISIONS_P1.md. Evidence: [endpoint](evidence/p2/1b/sepolia/endpoint.md).

## D-P2-010 · M3 automatic escrow settlement and refund

- Date / status: 2026-12-06 · LIVE_TESTNET + LIVE_HARDWARE · AGREED (P2 side verified on rev `604df44` / `5530412`; P1 acknowledged 2026-12-06 with the bench evidence in [evidence/p1/3/](evidence/p1/3/README.md))
- Plan says: D-P2-004 specifies direct refunds and the M2 adapter persists validated runner outcomes. M3 connects those outcomes to real Signet reservations.
- Decision: The guard holds 20,000 TestUSD atomic units per reservation. After verifying the committed reservation and persisting a bound result, P2's private lab worker calls `settle(runId, outcome, evidenceHash)` for a valid PASS or FAIL, paying the lab. For a confirmed infrastructure failure or a reserved slot the lab knows it cannot honor, the worker automatically calls `refund(runId, reasonHash)`. The guard returns the fee directly to the session buyer. An uncertain operation stays pending while P2 reconciles its original ID. The buyer may call `claimTimeout(runId)` on an outstanding reservation at or after lease expiry. Report a terminal payment only after verifying its commitment.
- Why: A measured firmware defect earns the test fee. A lab failure returns the reserved fee through the existing guard, using the existing lab signer and a single terminal transfer.
- Impact on P1 / interface: P2 deploys the bench-facing service on P1’s Windows host and owns signing and recovery. P1 uses the existing firmware, Python runner, CLI and bench v1 schema. P1 checks READY, pulls Board B during capture after P2 confirms reservation, reconnects B and verifies recovery. In the fresh paid FAIL session P1 supplies the capture, job ID, digest and logs showing one DUT-image flash across duplicate delivery. P1 records the hardware evidence and updates TRACKER_P1.md. These are operator tasks. Implementation and payment authorization belong to P2.
- Handover: Linked in [the M3 operator run sheet](docs/handover/2026-12-06-p2-to-p1-m3-run-sheet.md) and [the M3 completion handover](docs/handover/2026-12-06-p2-to-p1-after-m3.md); live receipts and verification commands are indexed in [evidence/p2/3/README.md](evidence/p2/3/README.md), [TRACKER_P2.md](TRACKER_P2.md), and [TRACKER.md](TRACKER.md). Reviewed revision: `604df44` (drill proof JSONs `5530412`). P1 acknowledgement: 2026-12-06, with [evidence/p1/3/](evidence/p1/3/README.md) and [TRACKER_P1.md](TRACKER_P1.md) row 3.

## D-P2-011 · Extended ENS agent-context profile and /health stability check

- Date / status: 2026-12-05 · LIVE_TESTNET + LIVE_HARDWARE (resolved live on Sepolia & `https://bench402.kronzter.dev/health` with `hardwareDispatchAvailable: true` on rev `604df44`)
- Plan says: Extend the owner-published ENS profile with the token and guard addresses, preserve `/health`, validate stable identity fields while accepting availability changes, and derive `/runs` on the verified origin.
- We do instead: Extend `agent-context` JSON with `token` (`0x1a5bb9e9a5bbafc2798252174244488252ec132e`) and `guard` (`0xef65be3595288ea84e261c83da91c860bc411094`), keep `agent-endpoint[http]` as `https://bench402.kronzter.dev/health`, check stable identity (`service`, `benchId`, `recipe`) plus boolean `hardwareDispatchAvailable`, enforce buyer policy checks (`requireContracts`, `expectedToken`, `expectedGuard`, `expectedPayee`, `expectedOrigin`), and derive `runsUrl` on `url.origin + '/runs'`.
- Why: Single `agent-context` text read keeps discovery compact and backward compatible while allowing `/health` to report `hardwareDispatchAvailable: true` once M3 enables paid dispatch.
- Impact on P1 / interface: None to P1's runner or Gate 0 schema; P2 buyer CLI and public readers consume the extended `agent-context`.

## D-P2-012 · Live SessionGuard deployment and 240 s immutable lease

- Date / status: 2026-12-05 · LIVE_TESTNET + LIVE_HARDWARE (Sessions 1–3 and Runs 1–3 settled/refunded on Signet rev `604df44`)
- Plan says: Estimate with actual constructor arguments, measure runner plus Signet commit latency, document margin, select the immutable `leaseDuration`, and deploy `SessionGuard` once on `tachi-signet-1` within the 1,000,000 gas cap.
- We do instead: Deploy `SessionGuard` once at `0xef65be3595288ea84e261c83da91c860bc411094` (tx `d32a473217fce12bed924c4312d582637cd527c09882fcb4d060e187188d6d86`, height `2094814`, `gasUsed: 823076`, `gasLimit: 987692`, `runtimeBytes: 3534`, `feeSats: 824`) with `token = 0x1a5bb9e9a5bbafc2798252174244488252ec132e`, `lab = 0x588311914d94e9dbef6e4d63961899ac8804dd37`, and `leaseDuration = 240` s. Separate `quoteExpiresAt` (`chainTime + 120` s) and `maxTimeoutSeconds = 120` payment wait from the 240 s on-chain job lease.
- Why: P1 measured `44.5–44.8 s` per hardware job (`bench-runner.ts` caps runs at `120 s`), Signet deployed/committed in `~12 s` (block time ~9 s behind wall clock, ~5 s/block), leaving ~183 s margin over a normal run and ~60 s margin over worst-case bounded runner + Signet settlement commit.
- Impact on P1 / interface: None to Gate 0 or quote ABI (`quote-vector.json` unchanged). Live addresses are recorded in [guard-deploy-proof.json](evidence/p2/3/guard-deploy-proof.json) and [ens-profile-proof.json](evidence/p2/3/ens-profile-proof.json).

## D-P2-013 · M4 session closeout, single 60,000 mint, and fresh bounded Session 4

- Date / status: 2026-12-06 · LIVE_TESTNET (Session 3 closed, mint committed, Session 4 opened on `tachi-signet-1`; M3 P1 `evidence/p1/3/` commit & `D-P2-010` ack pending)
- Plan says: Reconcile open signer journals, close expired Session 3 (`40000` available, `runCount: 1`), mint `60000` once if buyer balance `< 60000`, and open one fresh `60000` bounded session (`20000`/run, 2-run cap) pinned for the M4 agent mandate.
- We do instead:
  - Verified zero open signer journals across `server/.buyer-operations/` and `server/.operations/` and preflight spendable sats (`buyer: 299266`, `lab: 198539`) at Signet height `2100246` (`latest_block_time: 1796531308`), confirming Session 3 was expired (`expiresAt: 1796512105`, `available: 40000`, `liveReservations: 0`).
  - Updated `buyerClaimTimeout` and `buyerCloseSession` (`server/src/buyer.ts`) to resolve ENS + contract config via `readEnsProfileRecords` rather than failing when `/health` is offline (HTTP 530), and added `--ttl` and `--allow-offline` to `buyer-cli open-session` (`server/src/buyer-cli.ts`) so operator funding does not depend on P1's tunnel being live.
  - Closed Session 3 (`closeSession(3)` tx `911ea969acb734dca35f336649329183067c36e71aaff183768653c758c4ecdd`, `returnedAmount: 40000`), leaving `buyer: 40000`, `lab: 20000` (M3 fee preserved), `guard: 0`.
  - Minted `60000` atomic `TestUSD` once via lab-only `signet:mint` (tx `b17aa44ab89b1286abb320a34543b9989b588ac042052fbd2ca9423c31c962a5`, height `2100314`, `before: 40000`, `after: 100000`; recorded separately from M4 lab revenue).
  - Bounded `approve(guard, 60000)` and opened fresh **Session 4** (`openSession` with `86400` s TTL, tx `bee3fa978642f3c5881ac4ea49492a8eb0008c688b4a14485697e9b1823b5173`, `expiresAt: 1796618228`). Verified at height `2100374` (`blockTime: 1796531962`): `buyer: 40000`, `lab: 20000`, `guard: 60000`, `allowance: 0`, `Session 4` (`available: 60000`, `runCount: 0`, `liveReservations: 0`, `closed: false`).
- Why: Reclaims Session 3's expired unused balance cleanly, funds a fresh 2-run (`40000`) + cap-check (`20000` remaining) session with sufficient 24-hour window for the joined M4 rehearsal, and keeps `buyerCloseSession`/`buyerClaimTimeout` self-rescue independent of lab HTTP uptime.
- Impact on P1 / interface: None to P1's runner or Gate 0 schema. The M4 buyer CLI and MCP mandate pin `sessionId: 4` and cannot open another session. Signer files and journals remain outside the agent workspace.

## D-P2-014 · Additive build/count schema, D-P1-009 scope, authenticated /builds, simulation-only cap quote, and stdio MCP

- Date / status: 2026-12-06 · AGREED for the schema (P1 signed off `schema/bench-v1.schema.json` and D-P1-009 on 2026-12-06: all 30 P1 records validate, and an empty PDU is valid only under ADV_PAYLOAD_MALFORMED, matching `adv.py`). The build token on the Windows host is still pending
- Plan says: Validate additive `build`/`count` schema branches in both languages, accept pinned base `8354774b399a10b85958f195bffe9b5774083665` and bounded LF root-relative diffs over authenticated HTTPS, quote `ADMITTED` builds only, expose `resolve_lab`/`precheck_firmware`/`run_on_hardware` over stdio MCP, and obtain a simulation-only 402 quote for the 3rd-attempt `RunCapExceeded()` proof while preserving ordinary 409/client refusals.
- We do instead:
  - **Schema (`schema/bench-v1.schema.json`, `server/src/bench-record.ts`):** Add additive `build` (`ADMITTED`/`REJECTED`/`UNAVAILABLE`) and `count` branches validated in both Ajv 2020-12 and Python `verify.py` against all M1A/M2/M4 P1 records. Agree to `D-P1-009` scoped specifically to `FAIL / ADV_PAYLOAD_MALFORMED` (empty `payloadHex: ""` allowed only there; `PASS` and other `FAIL` codes still require non-empty `payloadHex`, and `ADV_NOT_SEEN` still requires `primaryPackets: []`).
  - **Authenticated `/builds` (`server/src/lab-service.ts`, `bench-runner.ts`, `bench-jobs.ts`, `status.ts`):** Protect `POST /builds` and `GET /builds/:buildId` with dedicated `BENCH402_BUILD_AUTH_TOKEN` (separate from `BENCH402_WORKER_AUTH_TOKEN` so buyers cannot access `/internal/jobs/*`). Pre-validate pinned base, LF endings, `firmware/example/main/ble_adv.c` path, and `<= 40` changed lines; write a service-owned patch and invoke `bench.py build` with `shell: false` and `DEFAULT_BUILD_TIMEOUT_MS = 195_000`. Cache `ADMITTED`/`REJECTED` by `(base, diffSha256)`, verify artifact SHA-256 on disk before returning cached `ADMITTED` or quoting/running, never cache `UNAVAILABLE`, and strip `imagePath`/host paths from HTTP responses.
  - **Built-image `POST /runs` + worker (`lab-service.ts`, `lab-worker.ts`, `evidence-hash.ts`):** Accept `image: 'built'` with `buildId`, bind `{ buildId, base, diffSha256 }` and `admittedSha256` through quote, durable job, runner `--image`, `/internal/jobs/:jobId` (`buildRecord`), and `FrozenEvidencePayload`.
  - **Simulation-only 3rd-attempt quote (`lab-service.ts`, `buyer.ts`):** Ordinary exhausted purchases still fail in client validation and return HTTP `409`. Explicit `simulationOnly: true` on `POST /runs` requires an open unexpired session at `runCount >= 2` with `available >= 20000`, skips `quote-slot.json` and `quotes/` persistence (so paid retry returns `404`), and returns an expiring `402` quote for `simulateThirdAttemptCap` (`evmCall` expecting exact `0xcd270357` `RunCapExceeded()`).
  - **Private stdio MCP (`server/src/buyer-mcp.ts`):** Wrap shared `buyer.ts` operations with `resolve_lab`, `precheck_firmware`, and `run_on_hardware` over newline-delimited JSON-RPC 2.0 stdio, pinning `sessionId`, origin, guard, token, payee, base, and optional digest, returning `resumableJobId` on post-reserve interruption, and stripping secrets from all responses.
- Why: Keeps Gate 0 `buggy`/`fixed` and `/internal/*` worker auth isolated, closes the `D-P1-009` / `D-P1-010` schema gap in both TypeScript and Python, and ensures the 3rd-attempt cap simulation cannot hold the bench slot or dispatch a run.
- Impact on P1 / interface: P1 reviews/signs off on `schema/bench-v1.schema.json` + `D-P1-009`, pulls the M4 server update on Windows, sets `BENCH402_BUILD_AUTH_TOKEN` in Windows `.env`, and restarts `npm start`.

## D-P2-015 · Unified M5 public console, simulation provenance boundary, fresh availability probe, sponsored visitor mandates, Gemini browser agent, and Streamable HTTP MCP

- Date / status: 2026-12-06 · PROPOSED (P1-facing additive `GET /health` availability fields backward-compatible; static site, judge service, Gemini browser agent, and Streamable HTTP MCP verified `LOCAL_PASS`; live external rehearsal pending operator credentials & P1 online)
- Plan says: Deliver one static public console under `site/` with a browser-local BLE simulator and schema-validated recorded evidence, plus a persistent P2-operated judge service connecting browser visitors and external MCP clients to isolated bounded Signet mandates.
- We do instead:
  - **Static console & provenance boundary (`site/`, commits `0961d00`..`45620dd`):** Scaffold Vite 6 + React 19 + TypeScript 5.9.3 + Vitest + Playwright (`site/`). Generate `site/src/data/publicData.ts` (`site/scripts/generate-public-data.mjs`) after Draft 2020-12 Ajv validation and strict provenance join checks (`site/src/data/provenance.ts`) across M3 live paid FAIL/refund records and P1 hardware-only records (`m4-local-repair-pass` explicitly labeled `Prepared repair` + `Hardware-only`). Keep `paidReplayComplete: false` until a single joined session supplies paid FAIL + agent diff + paid PASS + cap proof.
  - **BLE primary payload simulator (`site/src/sim/bleAdv.ts`, `SimulatorPanel.tsx`):** Enforce the 31-byte legacy primary PDU limit (3-byte Flags + 2-byte Name header + max 26 UTF-8 name bytes), highlight only name value bytes, mark edited outputs **Simulator prediction**, and keep run IDs, charges, receipts, and capture timestamps exclusive to real observations.
  - **Fresh availability probe (`server/src/lab-service.ts`, `status.ts`):** Preserve `{ service, benchId, recipe, hardwareDispatchAvailable }` on `GET /health` and add optional `checkRunnerHealth` returning additive `runnerStatus`, `availability` (`Available | Busy | Offline | Unknown`), and `lastCheckedAt`.
  - **Persistent P2 judge service & isolated visitor mandates (`server/src/judge-service.ts`, `judge-cli.ts`, commit `ae02fc2`):** Allocate opaque 128-bit `visitorSessionId` handles backed by finite sponsored 60,000 atomic TestUSD Signet sessions (20,000/test, 2-run cap), checking funds, unresolved signer journals, and bench health; serialize bench/signer operations across both browser and MCP transports; preserve paid journals and remaining budget on "Start over" (`/reset`).
  - **Hosted Gemini browser agent & Streamable HTTP MCP (`server/src/challenge-checkout.ts`, `browser-agent.ts`, `public-mcp.ts`, commit `a22b5fa`):** Isolate only `firmware/example/` into per-visitor workspaces (`prepareChallengeCheckout`), run `@google/genai` `3.7.0` with scoped tools (no keys/journals in workspace or tool outputs), serve Streamable HTTP MCP (`/mcp` with `Mcp-Session-Id`, reconnect, `DELETE` expiry, and offline `get_recorded_evidence`), preserve private stdio MCP (`server/src/buyer-mcp.ts`), and publish Claude Code, Gemini CLI, and Codex configs + shared prompt (`BringYourOwnAgentSection.tsx`).
- Why: Keeps static hosting (`vercel.json`) independent of live bench availability, prevents leaked credentials or fabricated paid replays, and shares one deterministic `buyer.ts` / `SessionGuard` core across CLI, stdio MCP, public HTTP MCP, and browser agent.
- Impact on P1 / interface: `GET /health` remains backward-compatible with `discovery.ts`; P1 acknowledges additive `runnerStatus`/`availability`/`lastCheckedAt` fields on `GET /health` (exposed automatically when `status.ts` runs with `benchJobs`). External-browser, live Signet, and live hardware M5 rehearsals remain pending.


## D-P2-016 · Own-agent console and two-build interactive bench

- Date: 2026-12-06. Supersedes the hosted-browser-agent portion of D-P2-015 at the user's explicit request.
- Replace the evidence-dashboard landing page with Home, Simulator, Live and Docs. Warm neutral typography and orange accents draw inspiration from Vesta; hardware illustrations and interactions are original HTML/CSS. Fonts are self-hosted with OFL licenses.
- Simulator demonstrates the fixed ble.adv missing-name failure and repaired-name success with browser-local state only. Simulated payments never appear as transaction receipts. No model/API key is required.
- Remove the Gemini runner, hosted start API and model SDK. Judges use their own MCP client with the pinned repo and constrained firmware diff. Keep the deterministic buyer, build admission, bench runner and settlement worker.
- Publish the exact shared MCP schemas in Docs and /agent-guide.txt. Add session inspection, session-bound timeout/close and cap simulation tools; the observer link refers only to the owning visitor session.
- Persist and reuse public MCP purchase identity before requesting payment, bind admitted builds to their originating session, reconcile completed open operations after restart, count persisted allocation intents once (including uncertain opens), and block replacement allocations while opening is uncertain. Unknown signed transactions still require operator reconciliation.
- Observe existing purchase journals and chain state without reserving again. Refresh terminal payments even when lab HTTP is down; cache measurement evidence separately from payment state. Completion requires paid FAIL and PASS.
- No public release or live hardware/testnet success is implied by local tests. Evidence and current operator instructions are in evidence/p2/5/redesign.md and the updated M5 handover. AI assistance: Codex implementation and local verification. Human five-second comprehension, visual acceptance and physical rehearsal remain pending.

## D-P2-017 · Acknowledge Vercel site (`silica.kronzter.dev`) and place always-on Judge Service + Lab Worker on P1 host

- Date / status: 2026-12-06 · AGREED (amends D-P1-013 domain and D-P2-015/M5 hosting split. P1 acknowledged 2026-12-06 on these conditions: the testnet signer files are sent privately, never through Git or chat, and kept outside the repo with owner-only permissions; the `/health` runner probe is cached and skipped during dispatch before external judging, as requested in [the P1 → P2 notes](docs/handover/2026-12-06-p1-to-p2-m5-site-and-notes.md#2-request-cache-the-health-runner-probe); `VITE_CHALLENGE_REPO_URL` points to a challenge repo without `firmware/demo/` or `repair.patch`, not the full `kronzter/Bench402`)
- Plan says: P2 operates a persistent HTTPS judge service (`judge-cli.ts`, port `4030`) on a separate P2 host, and `D-P1-013` listed `console.kronzter.dev` on Vercel with `VITE_JUDGE_SERVICE_URL` unset.
- We do instead:
  - Acknowledge `D-P1-013`'s P1-hosted Vercel deployment (`site/` root on `main`) at the live observed domain `https://silica.kronzter.dev` (`console.kronzter.dev` does not resolve in DNS).
  - Run `judge-cli.ts` (port `4030`, `JUDGE_ALLOWED_ORIGIN=https://silica.kronzter.dev`) and `lab-worker-cli.ts` (`lab:worker`) on P1's always-on Windows bench host alongside `status.ts` (port `4020`), exposed via a second `cloudflared` hostname (e.g., `judge.kronzter.dev -> http://127.0.0.1:4030`).
  - Set `VITE_JUDGE_SERVICE_URL` to that HTTPS judge URL and `VITE_CHALLENGE_REPO_URL` in Vercel, then redeploy `silica.kronzter.dev`.
- Why: P2's local machine cannot stay online continuously for external judging, while P1's Windows bench host and Cloudflare tunnel already stay online continuously for the ESP32-S3 hardware.
- Impact on P1 / interface: Disclosed hackathon demo trust tradeoff — testnet-only `tachi-buyer.key` and `tachi-lab.key` reside on the same Windows host (in restricted local files outside the repo, never in `.env` values or browser/agent context). Zero schema or contract changes; `syncDir` already skips `fsync` on `win32` and `loadSignerFromFile` is pure file read. P1 pulls `main`, configures `BENCH402_BUILD_AUTH_TOKEN`, starts all three local Node processes + tunnel route, and sets `VITE_JUDGE_SERVICE_URL` in Vercel.

## D-P2-018 · Additive ENS receipt verification, MCP discovery CLI, and status-only key runbook

- Date / status: 2026-12-06 · LOCAL_PASS (live Sepolia writes, Cloudflare `judge.kronzter.dev` offline handshake, and fresh status-key drill pending operator execution; zero P1 impact)
- Plan says: Add read-only `ens:verify-receipt` and `ens:connect` CLIs, document and exercise a scoped `hil.status` key against `PermissionedResolver` with `setAddress` rejection simulation, and push only once live checks pass ([plan](docs/superpowers/plans/2026-12-06-ens-integrations.md)).
- We do instead:
  - Add read-only `npm --prefix server run ens:verify-receipt -- <name>` (`server/src/ens-verify-receipt.ts`) resolving `hil.receipt` via `ensClient()` on Sepolia and checking `verifyGuardTx()` against the pinned `SessionGuard` (`0xef65be3595288ea84e261c83da91c860bc411094`) with `PASS -> 1` / `FAIL -> 2` and a single matching `RunSettled` event.
  - Add read-only `npm --prefix server run ens:connect -- <registered-name>` (`server/src/ens-connect.ts`) reading only `agent-endpoint[mcp]` on Sepolia, requiring credential-free HTTPS `/mcp` with no query/fragment and no default URL, and printing `codex mcp add bench402 --url '<resolved URL>'` while keeping `agent-endpoint[http]` and `ens:resolve` untouched.
  - Document the exact operator drill in [docs/handover/2026-12-06-ens-integrations-runbook.md](docs/handover/2026-12-06-ens-integrations-runbook.md) against the verified deployed `PermissionedResolver` (`0x12216957D95e3Cc6d7ef902b7db5553406A07A84`, `grantSetterRoles(bytes,address)` `0xccd3eaff`, `EACUnauthorizedAccountRoles` `0x4b27a133`), record local tests + live read-only Sepolia/Signet probes in [evidence/p2/ens-integrations/README.md](evidence/p2/ens-integrations/README.md), and keep changes local without pushing while `judge.kronzter.dev` / `bench402.kronzter.dev` return HTTP `530` and resolver admin / fresh status keys are pending.
- Why: Keeps quote validation, signing, escrow, firmware, and the locked `bench-v1` schema untouched while providing deterministic read-only ENS verification and clear operator steps for the live proofs.
- Impact on P1 / interface: None to P1's runner, firmware, or `bench-v1.schema.json`. Restoring `judge.kronzter.dev` with `JUDGE_MAX_SPONSORED_SESSIONS=0` is documented in the runbook for the Task 2 live handshake.
