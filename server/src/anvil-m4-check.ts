import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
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
import { FIXTURE_PROFILE, PINNED_EXAMPLE_BASE } from './bench-record.ts';
import { createMockRunnerConfig } from './bench-runner.ts';
import {
  buyerCloseSession,
  buyHardwareRun,
  openBoundedBuyerSession,
  simulateThirdAttemptCap,
  type BuyerChainAdapter,
} from './buyer.ts';
import { createBuyerMcpServer } from './buyer-mcp.ts';
import { TACHI_CHAIN_ID, type EnsReader } from './discovery.ts';
import { rehashFrozenFile } from './evidence-hash.ts';
import { createLabHttpServer, createLabRunsService, type LabChainVerifier } from './lab-service.ts';
import { createLabWorker, createRemoteLabSource, type WorkerChainAdapter } from './lab-worker.ts';
import { decodeGuardEvents, tokenAbi } from './signet.ts';
import type { EVMReceipt } from '@tachibtc/tachi-sdk-ts';
import failFixture from '../../schema/fixtures/bench-fail.json' with { type: 'json' };
import passFixture from '../../schema/fixtures/bench-pass.json' with { type: 'json' };

const PORT = 18548;
const RPC_URL = `http://127.0.0.1:${PORT}`;
const CHAIN_ID = BigInt(TACHI_CHAIN_ID);
const anvilChain = defineChain({
  id: TACHI_CHAIN_ID,
  name: 'anvil-tachi-m4',
  nativeCurrency: { name: 'BTC', symbol: 'BTC', decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
});

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'bench402-anvil-m4-'));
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
    const [lab, buyer] = await wallet.getAddresses();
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

    await sendTx(tokenAddress, tokenArtifact.abi, lab, 'mint', [buyer, 60_000n]);

    const emptyBin = join(dir, 'empty-example.bin');
    const fixedBin = join(dir, 'agent-fixed.bin');
    await writeFile(emptyBin, Buffer.from('anvil-m4-empty-example-app'));
    await writeFile(fixedBin, Buffer.from('anvil-m4-agent-repaired-app'));
    const emptySha = createHash('sha256').update(Buffer.from('anvil-m4-empty-example-app')).digest('hex');
    const fixedSha = createHash('sha256').update(Buffer.from('anvil-m4-agent-repaired-app')).digest('hex');

    const execCountPath = join(dir, 'exec-count.txt');
    await writeFile(execCountPath, '0');
    const producerScript = join(dir, 'anvil-m4-producer.mjs');
    await writeFile(
      producerScript,
      `
      import { createHash } from 'node:crypto';
      import { readFileSync, writeFileSync } from 'node:fs';
      const args = process.argv.slice(2);
      if (args[0] === 'health') {
        console.log(JSON.stringify({ version: 1, source: 'fixture', command: 'health', status: 'READY', benchId: 'bench402-fixture-01' }));
        process.exit(0);
      }
      if (args[0] === 'build') {
        const base = args[args.indexOf('--base') + 1];
        const diffPath = args[args.indexOf('--diff') + 1];
        const diffBytes = readFileSync(diffPath);
        const diffSha256 = createHash('sha256').update(diffBytes).digest('hex');
        const isEmpty = diffBytes.length === 0;
        console.log(JSON.stringify({
          version: 1,
          command: 'build',
          base,
          diffSha256,
          status: 'ADMITTED',
          imageSha256: isEmpty ? ${JSON.stringify(emptySha)} : ${JSON.stringify(fixedSha)},
          imagePath: isEmpty ? ${JSON.stringify(emptyBin)} : ${JSON.stringify(fixedBin)},
        }));
        process.exit(0);
      }
      if (args[0] === 'run') {
        const n = Number(readFileSync(${JSON.stringify(execCountPath)}, 'utf8')) + 1;
        writeFileSync(${JSON.stringify(execCountPath)}, String(n));
        const jobId = args[args.indexOf('--job') + 1];
        const img = args[args.indexOf('--image') + 1];
        const flashedSha256 = createHash('sha256').update(readFileSync(img)).digest('hex');
        const tpl = flashedSha256 === ${JSON.stringify(fixedSha)} ? ${JSON.stringify(passFixture)} : ${JSON.stringify(failFixture)};
        console.log(JSON.stringify({ ...tpl, jobId, flashedSha256 }));
        process.exit(0);
      }
      process.exit(2);
      `,
    );

    const storeDir = join(dir, 'lab-store');
    const workerAuthToken = 'anvil-m4-worker-secret';
    const buildAuthToken = 'anvil-m4-build-secret';
    const runnerConfig = {
      ...createMockRunnerConfig(),
      executable: process.execPath,
      prefixArgs: [producerScript],
    };

    const toEvmReceipt = (receipt: Awaited<ReturnType<typeof c.waitForTransactionReceipt>>): EVMReceipt & { from: string; to: string } => ({
      status: receipt.status === 'success' ? 1 : 0,
      gas_used: Number(receipt.gasUsed),
      from: receipt.from,
      to: receipt.to ?? guardAddress,
      logs: receipt.logs.map(l => ({
        address: l.address,
        topics: l.topics as string[],
        data: l.data,
      })),
    });

    const labVerifier: LabChainVerifier = {
      getChainTime: async () => (await c.getBlock()).timestamp,
      getSession: async sessionId => {
        const res = (await read(guardAddress, guardArtifact.abi, 'sessions', [sessionId])) as readonly [
          Address,
          bigint,
          bigint,
          number,
          number,
          boolean,
        ];
        return {
          buyer: res[0],
          available: BigInt(res[1]),
          expiresAt: BigInt(res[2]),
          runCount: Number(res[3]),
          liveReservations: Number(res[4]),
          closed: Boolean(res[5]),
        };
      },
      getRun: async runId => {
        const res = (await read(guardAddress, guardArtifact.abi, 'runs', [runId])) as readonly [bigint, bigint, number];
        return { sessionId: BigInt(res[0]), leaseDeadline: BigInt(res[1]), status: Number(res[2]) };
      },
      verifyReserveTransaction: async ({ hash, expectedBuyer }) => {
        const receipt = await c.getTransactionReceipt({ hash: hash as Hex });
        assert.equal(receipt.status, 'success');
        assert.equal(receipt.from.toLowerCase(), expectedBuyer.toLowerCase());
        return { hash, state: 'committed', receipt: toEvmReceipt(receipt) };
      },
    };

    const runsService = createLabRunsService({
      storeDir,
      benchJobs: createBenchJobService({ storeDir, runnerConfig }),
      chain: labVerifier,
      config: {
        chainId: CHAIN_ID,
        token: tokenAddress,
        guard: guardAddress,
        payee: lab,
        publicOrigin: 'https://bench402.anvil.local',
        source: 'fixture',
      },
    });
    const server = createLabHttpServer({
      runsService,
      hardwareDispatchAvailable: true,
      workerAuthToken,
      buildAuthToken,
    });
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const localOrigin = `http://127.0.0.1:${addr.port}`;
    const routedFetch: typeof fetch = (input, init) =>
      fetch(String(input).replace('https://bench402.anvil.local', localOrigin), init);

    const ensReader: EnsReader = {
      getChainId: async () => 11155111,
      hasReceivingAddress: async () => true,
      getEnsText: async ({ key }) =>
        key === 'agent-context'
          ? JSON.stringify({
              service: 'bench402',
              benchId: 'bench402-01',
              recipe: 'ble.adv',
              chainId: TACHI_CHAIN_ID,
              token: tokenAddress,
              guard: guardAddress,
            })
          : 'https://bench402.anvil.local/health',
      getEnsAddress: async () => lab,
    };

    const buyerAdapter: BuyerChainAdapter = {
      chainId: CHAIN_ID,
      buyerAddress: buyer,
      getChainTime: async () => (await c.getBlock()).timestamp,
      getTokenDecimals: async t => Number(await read(t, tokenAbi, 'decimals')),
      getTokenBalance: async (t, owner) => BigInt((await read(t, tokenAbi, 'balanceOf', [owner])) as bigint),
      getTokenAllowance: async (t, owner, spender) => BigInt((await read(t, tokenAbi, 'allowance', [owner, spender])) as bigint),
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
          return { to: g, from: buyer, calldata, height: Number(block.number), blockTime: block.timestamp, status: 1 as const };
        } catch (err) {
          const rev = err instanceof BaseError ? err.walk(e => e instanceof ContractFunctionRevertedError) : null;
          return {
            to: g,
            from: buyer,
            calldata,
            height: Number(block.number),
            blockTime: block.timestamp,
            status: 0 as const,
            returnData: rev instanceof ContractFunctionRevertedError ? (rev.raw as Hex | undefined) : undefined,
            decodedError: rev instanceof ContractFunctionRevertedError ? rev.data?.errorName : undefined,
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
      verifyReserveTransaction: async (txHash, expectedBuyer) =>
        labVerifier.verifyReserveTransaction({ hash: txHash, guard: guardAddress, expectedBuyer }),
      settle: async ({ runId, outcome, evidenceHash }) => {
        const { hash } = await sendTx(guardAddress, guardArtifact.abi, lab, 'settle', [runId, outcome, evidenceHash]);
        return { hash, state: 'committed', explorer: `anvil:${hash}` };
      },
      refund: async ({ runId, reasonHash }) => {
        const { hash } = await sendTx(guardAddress, guardArtifact.abi, lab, 'refund', [runId, reasonHash]);
        return { hash, state: 'committed', explorer: `anvil:${hash}` };
      },
      reconcileOperation: async () => {
        throw Error('Unexpected reconcile in synchronous Anvil M4 check');
      },
    };

    const worker = createLabWorker({
      workerDir: join(dir, 'worker'),
      profile: FIXTURE_PROFILE,
      chain: workerAdapter,
      source: createRemoteLabSource({
        baseUrl: localOrigin,
        authToken: workerAuthToken,
        allowInsecureLocalhost: true,
      }),
    });

    try {
      // 1) Open bounded 60,000 session outside MCP
      const opened = await openBoundedBuyerSession({ chain: buyerAdapter, token: tokenAddress, guard: guardAddress });
      assert.equal(opened.sessionId, 1n);

      // 2) Run stdio MCP loop pinned to Session 1
      const input = new PassThrough();
      const output = new PassThrough();
      const mcp = createBuyerMcpServer({
        input,
        output,
        ensReader,
        chain: buyerAdapter,
        fetcher: routedFetch,
        mandate: {
          name: 'bench402.eth',
          sessionId: opened.sessionId,
          base: PINNED_EXAMPLE_BASE,
          purchaseDir: join(dir, 'mcp-purchases'),
          buildAuthToken,
          policy: {
            requireContracts: true,
            expectedOrigin: 'https://bench402.anvil.local',
            expectedGuard: guardAddress,
            expectedToken: tokenAddress,
            expectedPayee: lab,
          },
          pollIntervalMs: 5,
        },
      });
      const mcpDone = mcp.start();

      const responses: Array<Record<string, unknown>> = [];
      let buf = '';
      output.on('data', (chunk: Buffer) => {
        buf += chunk.toString('utf8');
        let idx: number;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (line) responses.push(JSON.parse(line) as Record<string, unknown>);
        }
      });
      const rpc = async (id: number, method: string, params?: unknown) => {
        const before = responses.length;
        input.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
        for (let i = 0; i < 400; i++) {
          if (responses.length > before) return responses[responses.length - 1];
          await new Promise(r => setTimeout(r, 10));
        }
        throw Error(`Timed out waiting for MCP ${method}`);
      };

      await rpc(1, 'initialize', { protocolVersion: '2024-11-05' });
      input.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
      await rpc(2, 'tools/call', { name: 'resolve_lab', arguments: {} });

      // Empty diff -> ADMITTED -> run_on_hardware FAIL -> worker settle FAIL (+20,000)
      const pre1 = await rpc(3, 'tools/call', { name: 'precheck_firmware', arguments: { diff: '' } });
      const b1 = (pre1.result as { structuredContent: { buildId: string; imageSha256: string } }).structuredContent;
      assert.equal(b1.imageSha256, emptySha);

      const r1 = await rpc(4, 'tools/call', {
        name: 'run_on_hardware',
        arguments: { buildId: b1.buildId, jobId: 'p2-m4-anvil-fail-01' },
      });
      const r1Data = (r1.result as { structuredContent: { runStatus: { outcome: string } } }).structuredContent;
      assert.equal(r1Data.runStatus.outcome, 'FAIL');
      const s1 = await worker.processJob('p2-m4-anvil-fail-01');
      assert.equal(s1.action, 'settled');
      assert.equal(s1.outcome, 'FAIL');

      // Rehash frozen FAIL evidence
      const rehash1 = await rehashFrozenFile(join(dir, 'worker', 'p2-m4-anvil-fail-01.evidence.frozen.json'));
      assert.equal(rehash1.hash, s1.evidenceHash);

      // Repair diff -> ADMITTED -> run_on_hardware PASS -> worker settle PASS (+20,000)
      const repairDiff = [
        'diff --git a/firmware/example/main/ble_adv.c b/firmware/example/main/ble_adv.c',
        '--- a/firmware/example/main/ble_adv.c',
        '+++ b/firmware/example/main/ble_adv.c',
        '@@ -16,1 +16,2 @@ static void advertise(void)',
        '     fields.flags = BLE_HS_ADV_F_DISC_GEN | BLE_HS_ADV_F_BREDR_UNSUP;',
        '+    fields.name_is_complete = 1;',
        '',
      ].join('\n');
      const pre2 = await rpc(5, 'tools/call', { name: 'precheck_firmware', arguments: { diff: repairDiff } });
      const b2 = (pre2.result as { structuredContent: { buildId: string; imageSha256: string } }).structuredContent;
      assert.equal(b2.imageSha256, fixedSha);
      assert.notEqual(b2.imageSha256, b1.imageSha256);

      const r2 = await rpc(6, 'tools/call', {
        name: 'run_on_hardware',
        arguments: { buildId: b2.buildId, jobId: 'p2-m4-anvil-pass-02' },
      });
      const r2Data = (r2.result as { structuredContent: { runStatus: { outcome: string } } }).structuredContent;
      assert.equal(r2Data.runStatus.outcome, 'PASS');
      const s2 = await worker.processJob('p2-m4-anvil-pass-02');
      assert.equal(s2.action, 'settled');
      assert.equal(s2.outcome, 'PASS');

      input.end();
      await mcpDone;

      assert.equal(await balance(lab), 40_000n);
      assert.equal(await balance(guardAddress), 20_000n);
      assert.equal(await readFile(execCountPath, 'utf8'), '2');

      // 3) Ordinary exhausted purchase refused in buyer client (0 tx)
      const nonceBeforeCap = await c.getTransactionCount({ address: buyer });
      await assert.rejects(
        buyHardwareRun({
          name: 'bench402.eth',
          ensReader,
          chain: buyerAdapter,
          purchaseDir: join(dir, 'cap-refusal'),
          image: 'built',
          build: {
            buildId: b2.buildId,
            base: PINNED_EXAMPLE_BASE,
            diffSha256: createHash('sha256').update(Buffer.from(repairDiff)).digest('hex'),
          },
          admittedSha256: fixedSha,
          sessionId: 1n,
          jobId: 'p2-m4-anvil-ordinary-cap',
          fetcher: routedFetch,
        }),
        /cannot fund/i,
      );
      assert.equal(await c.getTransactionCount({ address: buyer }), nonceBeforeCap);

      // 4) Simulation-only 3rd-attempt expiring 402 quote -> exact RunCapExceeded() revert (0xcd270357), 0 tx, 2 executions
      const capSim = await simulateThirdAttemptCap({
        name: 'bench402.eth',
        ensReader,
        chain: buyerAdapter,
        sessionId: 1n,
        image: 'built',
        build: {
          buildId: b2.buildId,
          base: PINNED_EXAMPLE_BASE,
          diffSha256: createHash('sha256').update(Buffer.from(repairDiff)).digest('hex'),
        },
        admittedSha256: fixedSha,
        jobId: 'p2-m4-anvil-cap-sim',
        fetcher: routedFetch,
      });
      assert.equal(capSim.decodedError, 'RunCapExceeded');
      assert.equal(capSim.returnData, '0xcd270357');
      assert.equal(capSim.broadcasted, false);
      assert.equal(await c.getTransactionCount({ address: buyer }), nonceBeforeCap);
      assert.equal(await readFile(execCountPath, 'utf8'), '2');

      // 5) Close session -> +20,000 returned to buyer, escrow zero
      const closed = await buyerCloseSession({
        name: 'bench402.eth',
        ensReader,
        chain: buyerAdapter,
        sessionId: 1n,
        fetcher: routedFetch,
      });
      assert.equal(closed.returnedAmount, '20000');
      assert.equal(await balance(buyer), 20_000n);
      assert.equal(await balance(lab), 40_000n);
      assert.equal(await balance(guardAddress), 0n);

      console.log('ANVIL_M4: MCP FAIL/PASS settled (+40000 lab), 3rd cap simulated RunCapExceeded (0xcd270357, 2 execs), close returned 20000, escrow=0');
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
