import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeFunctionData,
  http,
  type Abi,
  type Address,
  type Hex,
} from 'viem';
import { createBenchJobService } from './bench-jobs.ts';
import { createMockRunnerConfig } from './bench-runner.ts';
import { FIXTURE_IMAGES, FIXTURE_PROFILE } from './bench-record.ts';
import { TACHI_CHAIN_ID, type EnsReader } from './discovery.ts';
import { rehashFrozenFile } from './evidence-hash.ts';
import { createLabHttpServer, createLabRunsService, type LabChainVerifier } from './lab-service.ts';
import { createLabWorker, createRemoteLabSource, type WorkerChainAdapter } from './lab-worker.ts';
import {
  buyerClaimTimeout,
  buyerCloseSession,
  buyerStatus,
  buyHardwareRun,
  type BuyerChainAdapter,
} from './buyer.ts';
import { build402Envelope, buildBleAdvQuote } from './runs-protocol.ts';
import { decodeGuardEvents, tokenAbi } from './signet.ts';
import type { EVMReceipt } from '@tachibtc/tachi-sdk-ts';
import failFixture from '../../schema/fixtures/bench-fail.json' with { type: 'json' };
import passFixture from '../../schema/fixtures/bench-pass.json' with { type: 'json' };

const PORT = 18547;
const RPC_URL = `http://127.0.0.1:${PORT}`;
const CHAIN_ID = BigInt(TACHI_CHAIN_ID);
const anvilChain = defineChain({
  id: TACHI_CHAIN_ID,
  name: 'anvil-tachi',
  nativeCurrency: { name: 'BTC', symbol: 'BTC', decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
});

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'bench402-anvil-m3-'));
  const proc = spawn(
    'anvil',
    ['--host', '127.0.0.1', '--port', String(PORT), '--chain-id', String(TACHI_CHAIN_ID), '--hardfork', 'cancun', '--silent'],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  let startupError = '';
  proc.stderr.on('data', chunk => {
    startupError += String(chunk);
  });

  const c = createPublicClient({ chain: anvilChain, transport: http(RPC_URL, { retryCount: 0 }) });
  try {
    for (let i = 0; ; i++) {
      if (proc.exitCode !== null || i === 50) throw Error(`Anvil failed to start: ${startupError}`);
      try {
        await c.getChainId();
        break;
      } catch {
        await new Promise(r => setTimeout(r, 100));
      }
    }

    const wallet = createWalletClient({ chain: anvilChain, transport: http(RPC_URL) });
    const [lab, buyer, wrongPayee] = await wallet.getAddresses();
    const load = async (name: string) =>
      JSON.parse(await readFile(new URL(`../../contracts/artifacts/${name}.json`, import.meta.url), 'utf8')) as {
        abi: Abi;
        bytecode: Hex;
      };
    const tokenArtifact = await load('TestUSD');
    const guardArtifact = await load('SessionGuard');

    const deploy = async (artifact: { abi: Abi; bytecode: Hex }, args: unknown[]) => {
      const hash = await wallet.deployContract({ account: lab, ...artifact, args });
      const receipt = await c.waitForTransactionReceipt({ hash });
      assert.equal(receipt.status, 'success');
      return receipt.contractAddress!;
    };

    const tokenAddress = await deploy(tokenArtifact, [lab]);
    const guardAddress = await deploy(guardArtifact, [tokenAddress, lab, 240n]);

    const sendTx = async (address: Address, abi: Abi, account: Address, functionName: string, args: unknown[] = []) => {
      const { request } = await c.simulateContract({ address, abi, account, functionName, args });
      const hash = await wallet.writeContract(request);
      const receipt = await c.waitForTransactionReceipt({ hash });
      assert.equal(receipt.status, 'success');
      return { hash, receipt };
    };
    const read = (address: Address, abi: Abi, functionName: string, args: unknown[] = []) =>
      c.readContract({ address, abi, functionName, args });
    const balance = (owner: Address) => read(tokenAddress, tokenArtifact.abi, 'balanceOf', [owner]) as Promise<bigint>;

    // Fund buyer with 180,000 atomic units across 3 sessions (60,000 each)
    for (let i = 0; i < 3; i++) {
      await sendTx(tokenAddress, tokenArtifact.abi, lab, 'mint', [buyer, 60_000n]);
    }

    // Create programmable mock producer tracking execution count and supporting INFRA_ERROR mode
    const countPath = join(dir, 'exec-count.txt');
    const modePath = join(dir, 'producer-mode.txt');
    const scriptPath = join(dir, 'anvil-producer.mjs');
    await writeFile(countPath, '0');
    await writeFile(modePath, 'fail');
    await writeFile(
      scriptPath,
      `
      import { readFileSync, writeFileSync } from 'node:fs';
      const args = process.argv.slice(2);
      if (args[0] === 'health') {
        process.stdout.write(JSON.stringify({ version: 1, source: 'fixture', command: 'health', status: 'READY', benchId: 'bench402-fixture-01' }) + '\\n');
        process.exit(0);
      }
      if (args[0] !== 'run') process.exit(2);
      const n = Number(readFileSync(${JSON.stringify(countPath)}, 'utf8')) + 1;
      writeFileSync(${JSON.stringify(countPath)}, String(n));
      const jobId = args[args.indexOf('--job') + 1];
      const image = args[args.indexOf('--image') + 1];
      const mode = readFileSync(${JSON.stringify(modePath)}, 'utf8').trim();
      if (mode === 'infra') {
        process.stdout.write(JSON.stringify({
          version: 1, source: 'fixture', command: 'run', jobId, recipe: 'ble.adv', expectedName: 'LabSensor',
          outcome: 'INFRA_ERROR',
          finding: { code: 'CAPTURE_INTERRUPTED', detail: 'Scanner disconnected during capture on Anvil drill' },
          flashedSha256: ${JSON.stringify(failFixture.flashedSha256)},
          uart: { excerpt: '... advertising started ...' }
        }) + '\\n');
        process.exit(0);
      }
      const tpl = image.includes('fixed') ? ${JSON.stringify(passFixture)} : ${JSON.stringify(failFixture)};
      process.stdout.write(JSON.stringify({ ...tpl, jobId }) + '\\n');
      process.exit(0);
      `,
      { mode: 0o755 },
    );

    const storeDir = join(dir, 'lab-store');
    const runnerConfig = { ...createMockRunnerConfig(), executable: process.execPath, prefixArgs: [scriptPath] };
    const benchJobs = createBenchJobService({ storeDir, runnerConfig });

    const toEvmReceipt = (r: Awaited<ReturnType<typeof c.waitForTransactionReceipt>>): EVMReceipt & { from?: string; to?: string } => ({
      status: r.status === 'success' ? 1 : 0,
      gas_used: Number(r.gasUsed),
      from: r.from,
      to: r.to ?? undefined,
      logs: r.logs.map(l => ({ address: l.address, topics: [...l.topics], data: l.data })),
    });

    const labVerifier: LabChainVerifier = {
      getChainTime: async () => (await c.getBlock()).timestamp,
      getSession: async sessionId => {
        const res = (await read(guardAddress, guardArtifact.abi, 'sessions', [sessionId])) as readonly [Address, bigint, bigint, number, number, boolean];
        return { buyer: res[0], available: BigInt(res[1]), expiresAt: BigInt(res[2]), runCount: Number(res[3]), liveReservations: Number(res[4]), closed: Boolean(res[5]) };
      },
      getRun: async runId => {
        const res = (await read(guardAddress, guardArtifact.abi, 'runs', [runId])) as readonly [bigint, bigint, number];
        return { sessionId: BigInt(res[0]), leaseDeadline: BigInt(res[1]), status: Number(res[2]) };
      },
      verifyReserveTransaction: async ({ hash, guard, expectedBuyer }) => {
        const r = await c.getTransactionReceipt({ hash: hash as Hex });
        assert.equal(r.status, 'success');
        assert.equal(r.from.toLowerCase(), expectedBuyer.toLowerCase());
        assert.equal(r.to?.toLowerCase(), guard.toLowerCase());
        return { hash, state: 'committed', receipt: toEvmReceipt(r) };
      },
    };

    const workerAuthToken = 'anvil-worker-secret';
    const runsService = createLabRunsService({
      storeDir,
      benchJobs,
      chain: labVerifier,
      config: {
        chainId: CHAIN_ID,
        token: tokenAddress,
        guard: guardAddress,
        payee: lab,
        publicOrigin: 'https://bench402.anvil.local',
        source: 'fixture',
        minRemainingLeaseSeconds: 120,
      },
    });
    const server = createLabHttpServer({ runsService, hardwareDispatchAvailable: true, workerAuthToken });
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const httpPort = (server.address() as { port: number }).port;
    const localOrigin = `http://127.0.0.1:${httpPort}`;

    const ensReader: EnsReader = {
      getChainId: async () => 11155111,
      hasReceivingAddress: async () => true,
      getEnsText: async ({ key }) =>
        key === 'agent-context'
          ? JSON.stringify({ service: 'bench402', benchId: 'bench402-01', recipe: 'ble.adv', chainId: TACHI_CHAIN_ID, token: tokenAddress, guard: guardAddress })
          : 'https://bench402.anvil.local/health',
      getEnsAddress: async () => lab,
    };

    // Route https://bench402.anvil.local -> local Anvil HTTP server for buyer calls
    const routedFetch: typeof fetch = (input, init) => {
      const url = String(input).replace('https://bench402.anvil.local', localOrigin);
      return fetch(url, init);
    };

    const buyerAdapter: BuyerChainAdapter = {
      chainId: CHAIN_ID,
      buyerAddress: buyer,
      getChainTime: async () => (await c.getBlock()).timestamp,
      getTokenDecimals: async t => Number(await read(t, tokenAbi, 'decimals')),
      getTokenBalance: async (t, owner) => BigInt(await read(t, tokenAbi, 'balanceOf', [owner]) as bigint),
      getTokenAllowance: async (t, owner, spender) => BigInt(await read(t, tokenAbi, 'allowance', [owner, spender]) as bigint),
      getGuardConfig: async g => {
        const [t, l, d] = await Promise.all([
          read(g, guardArtifact.abi, 'token') as Promise<Address>,
          read(g, guardArtifact.abi, 'lab') as Promise<Address>,
          read(g, guardArtifact.abi, 'leaseDuration') as Promise<bigint>,
        ]);
        return { token: t, lab: l, leaseDuration: d };
      },
      getSession: (_g, sessionId) => labVerifier.getSession(sessionId),
      getRun: (_g, runId) => labVerifier.getRun(runId),
      approveToken: async (t, spender, amount) => {
        const { hash } = await sendTx(t, tokenArtifact.abi, buyer, 'approve', [spender, amount]);
        return { hash };
      },
      openSession: async (g, expiresAt) => {
        const { hash, receipt } = await sendTx(g, guardArtifact.abi, buyer, 'openSession', [expiresAt]);
        const ev = decodeGuardEvents(toEvmReceipt(receipt), g).find(e => e.eventName === 'SessionOpened')!;
        const args = ev.args as { sessionId: bigint; budget: bigint; expiresAt: bigint };
        return { hash, sessionId: args.sessionId, budget: args.budget, expiresAt: args.expiresAt };
      },
      reserve: async (g, quote) => {
        const { hash, receipt } = await sendTx(g, guardArtifact.abi, buyer, 'reserve', [quote]);
        const ev = decodeGuardEvents(toEvmReceipt(receipt), g).find(e => e.eventName === 'RunReserved')!;
        const args = ev.args as { runId: bigint; sessionId: bigint; leaseDeadline: bigint; quoteHash: Hex };
        return { hash, runId: args.runId, sessionId: args.sessionId, leaseDeadline: args.leaseDeadline, quoteHash: args.quoteHash };
      },
      claimTimeout: async (g, runId) => {
        const { hash } = await sendTx(g, guardArtifact.abi, buyer, 'claimTimeout', [runId]);
        return { hash };
      },
      closeSession: async (g, sessionId) => {
        const { hash, receipt } = await sendTx(g, guardArtifact.abi, buyer, 'closeSession', [sessionId]);
        const ev = decodeGuardEvents(toEvmReceipt(receipt), g).find(e => e.eventName === 'SessionClosedEvent')!;
        const args = ev.args as { returnedAmount: bigint };
        return { hash, returnedAmount: args.returnedAmount };
      },
      simulateReserve: async (g, quote) => {
        const block = await c.getBlock();
        const calldata = encodeFunctionData({ abi: guardArtifact.abi, functionName: 'reserve', args: [quote] });
        try {
          await c.simulateContract({ address: g, abi: guardArtifact.abi, account: buyer, functionName: 'reserve', args: [quote] });
          return {
            to: g,
            from: buyer,
            calldata,
            height: Number(block.number),
            blockTime: block.timestamp,
            status: 1 as const,
          };
        } catch (err) {
          const rev = err instanceof BaseError ? err.walk(e => e instanceof ContractFunctionRevertedError) : null;
          const decodedError = rev instanceof ContractFunctionRevertedError ? rev.data?.errorName : undefined;
          return {
            to: g,
            from: buyer,
            calldata,
            height: Number(block.number),
            blockTime: block.timestamp,
            status: 0 as const,
            returnData: rev instanceof ContractFunctionRevertedError ? (rev.raw as Hex | undefined) : undefined,
            decodedError,
          };
        }
      },
    };

    const workerAdapter: WorkerChainAdapter = {
      chainId: CHAIN_ID,
      labAddress: lab,
      guardAddress,
      tokenAddress,
      getChainTime: async () => (await c.getBlock()).timestamp,
      getRun: labVerifier.getRun,
      verifyReserveTransaction: async (txHash, expectedBuyer) => labVerifier.verifyReserveTransaction({ hash: txHash, guard: guardAddress, expectedBuyer }),
      settle: async ({ runId, outcome, evidenceHash }) => {
        const { hash } = await sendTx(guardAddress, guardArtifact.abi, lab, 'settle', [runId, outcome, evidenceHash]);
        return { hash, state: 'committed', explorer: `anvil:${hash}` };
      },
      refund: async ({ runId, reasonHash }) => {
        const { hash } = await sendTx(guardAddress, guardArtifact.abi, lab, 'refund', [runId, reasonHash]);
        return { hash, state: 'committed', explorer: `anvil:${hash}` };
      },
      reconcileOperation: async () => {
        throw Error('Unexpected reconcile in synchronous Anvil check');
      },
    };

    const remoteSource = createRemoteLabSource({
      baseUrl: localOrigin,
      authToken: workerAuthToken,
      allowInsecureLocalhost: true,
    });
    const worker = createLabWorker({
      workerDir: join(dir, 'worker'),
      profile: FIXTURE_PROFILE,
      chain: workerAdapter,
      source: remoteSource,
    });

    try {
      // A) Client refusal (0 RPC sends) on mismatched 402 quote
      const nonceBeforeRefusal = await c.getTransactionCount({ address: buyer });
      await assert.rejects(
        buyHardwareRun({
          name: 'bench402.eth',
          ensReader,
          chain: buyerAdapter,
          purchaseDir: join(dir, 'purchases-refusal'),
          image: 'buggy',
          jobId: 'p2-m3-refusal-01',
          sessionId: 1n,
          admittedSha256: FIXTURE_IMAGES.buggy.admittedSha256,
          fetcher: (async (input: string | URL | Request, init?: RequestInit) => {
            const url = String(input);
            if (url.endsWith('/health')) return routedFetch(input, init);
            const built = buildBleAdvQuote({
              chainId: CHAIN_ID,
              guard: guardAddress,
              quoteId: `0x${'ee'.repeat(32)}`,
              sessionId: 1n,
              buyer,
              jobId: 'p2-m3-refusal-01',
              firmwareSha256: FIXTURE_IMAGES.buggy.admittedSha256,
              expiresAt: (await c.getBlock()).timestamp + 120n,
              payee: wrongPayee,
            });
            return new Response(
              JSON.stringify(build402Envelope({ source: 'fixture', resource: 'https://bench402.anvil.local/runs', token: tokenAddress, guard: guardAddress, chainId: CHAIN_ID, jobId: 'p2-m3-refusal-01', firmwareSha256: FIXTURE_IMAGES.buggy.admittedSha256, quote: built.quote, quoteHash: built.quoteHash })),
              { status: 402, headers: { 'content-type': 'application/json' } },
            );
          }) as typeof fetch,
        }),
        /payee|Session/,
      );
      assert.equal(await c.getTransactionCount({ address: buyer }), nonceBeforeRefusal);
      console.log('ANVIL_M3: client refusal sent 0 transactions');

      // B) Drill 1: Post-reserve INFRA_ERROR -> automatic refund + close session
      await writeFile(modePath, 'infra');
      const refundBuy = await buyHardwareRun({
        name: 'bench402.eth',
        ensReader,
        chain: buyerAdapter,
        purchaseDir: join(dir, 'purchases'),
        image: 'buggy',
        jobId: 'p2-m3-anvil-refund-01',
        admittedSha256: FIXTURE_IMAGES.buggy.admittedSha256,
        fetcher: routedFetch,
        pollIntervalMs: 10,
      });
      assert.equal(refundBuy.runStatus.outcome, 'INFRA_ERROR');
      const refundWorkerRes = await worker.processJob('p2-m3-anvil-refund-01');
      assert.equal(refundWorkerRes.action, 'refunded');
      assert.equal((await rehashFrozenFile(join(dir, 'worker', 'p2-m3-anvil-refund-01.refund.frozen.json'))).hash, refundWorkerRes.reasonHash);
      const s1AfterRefund = await buyerAdapter.getSession(guardAddress, 1n);
      assert.equal(s1AfterRefund.runCount, 1);
      assert.equal(s1AfterRefund.available, 40_000n);
      const close1 = await buyerCloseSession({ name: 'bench402.eth', ensReader, chain: buyerAdapter, sessionId: 1n, fetcher: routedFetch });
      assert.equal(close1.returnedAmount, '40000');
      assert.equal(await balance(buyer), 180_000n);
      console.log('ANVIL_M3: post-reserve INFRA_ERROR refunded 20000, runCount stayed consumed (1), close returned 40000');

      // C) Drill 2: Paid FAIL (with duplicate retry = 1 exec) + paid PASS + RunCapExceeded simulation vs committed revert
      await writeFile(modePath, 'normal');
      const failBuy = await buyHardwareRun({
        name: 'bench402.eth',
        ensReader,
        chain: buyerAdapter,
        purchaseDir: join(dir, 'purchases'),
        image: 'buggy',
        jobId: 'p2-m3-anvil-fail-01',
        admittedSha256: FIXTURE_IMAGES.buggy.admittedSha256,
        fetcher: routedFetch,
        pollIntervalMs: 10,
      });
      // Duplicate retry via same buyer purchase
      await buyHardwareRun({
        name: 'bench402.eth',
        ensReader,
        chain: buyerAdapter,
        purchaseDir: join(dir, 'purchases'),
        image: 'buggy',
        jobId: 'p2-m3-anvil-fail-01',
        admittedSha256: FIXTURE_IMAGES.buggy.admittedSha256,
        fetcher: routedFetch,
        pollIntervalMs: 10,
      });
      assert.equal(failBuy.runStatus.outcome, 'FAIL');
      const failSettle = await worker.processJob('p2-m3-anvil-fail-01');
      assert.equal(failSettle.action, 'settled');
      assert.equal((await rehashFrozenFile(join(dir, 'worker', 'p2-m3-anvil-fail-01.evidence.frozen.json'))).hash, failSettle.evidenceHash);
      const failPublic = await buyerStatus({ name: 'bench402.eth', ensReader, chain: buyerAdapter, jobId: 'p2-m3-anvil-fail-01', sessionId: 2n, runId: BigInt(failBuy.runId), fetcher: routedFetch });
      assert.equal((failPublic.remote as { settlement?: { txHash?: string } }).settlement?.txHash, failSettle.txHash);

      const passBuy = await buyHardwareRun({
        name: 'bench402.eth',
        ensReader,
        chain: buyerAdapter,
        purchaseDir: join(dir, 'purchases'),
        image: 'fixed',
        jobId: 'p2-m3-anvil-pass-01',
        sessionId: 2n,
        admittedSha256: FIXTURE_IMAGES.fixed.admittedSha256,
        fetcher: routedFetch,
        pollIntervalMs: 10,
      });
      assert.equal(passBuy.runStatus.outcome, 'PASS');
      const passSettle = await worker.processJob('p2-m3-anvil-pass-01');
      assert.equal(passSettle.action, 'settled');
      assert.equal(await balance(lab), 40_000n);
      assert.equal(Number((await readFile(countPath, 'utf8')).trim()), 3); // 1 refund + 1 fail (dup=0 extra) + 1 pass

      // 3rd reservation in session 2: simulation failure vs committed revert (manual gas limit)
      const capQuote = buildBleAdvQuote({
        chainId: CHAIN_ID,
        guard: guardAddress,
        quoteId: `0x${'fa'.repeat(32)}`,
        sessionId: 2n,
        buyer,
        jobId: 'p2-m3-anvil-cap-03',
        firmwareSha256: FIXTURE_IMAGES.buggy.admittedSha256,
        expiresAt: (await c.getBlock()).timestamp + 120n,
        payee: lab,
      });
      await assert.rejects(
        c.simulateContract({ address: guardAddress, abi: guardArtifact.abi, account: buyer, functionName: 'reserve', args: [capQuote.quote] }),
        error => {
          const cause = error instanceof BaseError ? error.walk(e => e instanceof ContractFunctionRevertedError) : undefined;
          assert.ok(cause instanceof ContractFunctionRevertedError);
          assert.equal(cause.data?.errorName, 'RunCapExceeded');
          return true;
        },
      );
      const revertTx = await wallet.writeContract({
        address: guardAddress,
        abi: guardArtifact.abi,
        account: buyer,
        functionName: 'reserve',
        args: [capQuote.quote],
        gas: 250_000n,
      });
      const revertReceipt = await c.waitForTransactionReceipt({ hash: revertTx });
      assert.equal(revertReceipt.status, 'reverted');
      console.log(`ANVIL_M3: 3rd run distinguished simulation RunCapExceeded from committed revert (${revertTx}, status=${revertReceipt.status})`);

      const close2 = await buyerCloseSession({ name: 'bench402.eth', ensReader, chain: buyerAdapter, sessionId: 2n, fetcher: routedFetch });
      assert.equal(close2.returnedAmount, '20000');

      // D) Drill 3: Timeout boundary (deadline - 1 vs exact deadline), live reservation blocks close, competing worker refund
      const timeoutBuy = await buyHardwareRun({
        name: 'bench402.eth',
        ensReader,
        chain: buyerAdapter,
        purchaseDir: join(dir, 'purchases'),
        image: 'buggy',
        jobId: 'p2-m3-anvil-timeout-01',
        admittedSha256: FIXTURE_IMAGES.buggy.admittedSha256,
        fetcher: routedFetch,
        wait: false,
      });
      await runsService.waitForInFlight('p2-m3-anvil-timeout-01');
      // Live reservation prevents closing
      await assert.rejects(buyerCloseSession({ name: 'bench402.eth', ensReader, chain: buyerAdapter, sessionId: 3n, fetcher: routedFetch }), /live reservation/i);

      const deadline = Number(timeoutBuy.leaseDeadline);
      await c.request({ method: 'evm_setNextBlockTimestamp' as never, params: [deadline - 1] as never });
      await c.request({ method: 'evm_mine' as never, params: [] as never });
      await assert.rejects(buyerClaimTimeout({ name: 'bench402.eth', ensReader, chain: buyerAdapter, runId: BigInt(timeoutBuy.runId), fetcher: routedFetch }), /Lease not expired/);

      await c.request({ method: 'evm_setNextBlockTimestamp' as never, params: [deadline] as never });
      await c.request({ method: 'evm_mine' as never, params: [] as never });
      const claimed = await buyerClaimTimeout({ name: 'bench402.eth', ensReader, chain: buyerAdapter, runId: BigInt(timeoutBuy.runId), fetcher: routedFetch });
      assert.equal(claimed.finalStatus, 4);

      // Competing worker after buyer timeout -> already-terminal, zero duplicate transfers
      const workerAfterTimeout = await worker.processJob('p2-m3-anvil-timeout-01');
      assert.equal(workerAfterTimeout.action, 'already-terminal');

      const close3 = await buyerCloseSession({ name: 'bench402.eth', ensReader, chain: buyerAdapter, sessionId: 3n, fetcher: routedFetch });
      assert.equal(close3.returnedAmount, '40000');

      assert.equal(await balance(lab), 40_000n);
      assert.equal(await balance(buyer), 140_000n);
      assert.equal(await balance(guardAddress), 0n);
      console.log('ANVIL_M3: timeout boundary (deadline - 1 refused, exact deadline claimed), competing worker skipped, escrow=0, lab=40000, buyer=140000');
    } finally {
      await new Promise<void>((r, e) => server.close(err => (err ? e(err) : r())));
    }
  } finally {
    proc.kill('SIGTERM');
    await rm(dir, { recursive: true, force: true });
  }
}

main().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
