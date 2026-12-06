import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Address, Hex } from 'viem';
import { createBenchJobService } from '../src/bench-jobs.ts';
import { PINNED_EXAMPLE_BASE, REPO_ROOT } from '../src/bench-record.ts';
import { createMockRunnerConfig } from '../src/bench-runner.ts';
import { createLabHttpServer, createLabRunsService, type LabChainVerifier } from '../src/lab-service.ts';
import { BLE_ADV_AMOUNT, BLE_ADV_PARAMS_HASH, hashJobId } from '../src/runs-protocol.ts';
import { guardAbi } from '../src/signet.ts';
import { encodeAbiParameters, encodeEventTopics } from 'viem';
import failFixture from '../../schema/fixtures/bench-fail.json' with { type: 'json' };
import passFixture from '../../schema/fixtures/bench-pass.json' with { type: 'json' };
import { createBuyerMcpServer } from '../src/buyer-mcp.ts';
import type { BuyerChainAdapter } from '../src/buyer.ts';
import type { EnsReader } from '../src/discovery.ts';
import { PassThrough } from 'node:stream';

const CHAIN_ID = 1413695561n;
const TOKEN = '0x1a5bb9e9a5bbafc2798252174244488252ec132e' as Address;
const GUARD = '0xef65be3595288ea84e261c83da91c860bc411094' as Address;
const LAB = '0x588311914d94e9dbef6e4d63961899ac8804dd37' as Address;
const BUYER = '0x791dac27b928c6e5d44aed88e1e47521a16f1eb4' as Address;

test('buyer MCP handles initialize, tools/list, resolve_lab, precheck_firmware, run_on_hardware, identical retry, disconnect/pending/recovery, and stdio process', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bench402-mcp-'));
  try {
    const emptyBin = join(dir, 'empty-app.bin');
    const fixedBin = join(dir, 'fixed-app.bin');
    await writeFile(emptyBin, Buffer.from('empty-example-binary'));
    await writeFile(fixedBin, Buffer.from('fixed-example-binary'));
    const emptySha = createHash('sha256').update(Buffer.from('empty-example-binary')).digest('hex');
    const fixedSha = createHash('sha256').update(Buffer.from('fixed-example-binary')).digest('hex');

    const runCountPath = join(dir, 'run-count.txt');
    await writeFile(runCountPath, '0');
    const mockScript = join(dir, 'mcp-mock-runner.mjs');
    await writeFile(
      mockScript,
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
        const n = Number(readFileSync(${JSON.stringify(runCountPath)}, 'utf8')) + 1;
        writeFileSync(${JSON.stringify(runCountPath)}, String(n));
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
    const runnerConfig = { ...createMockRunnerConfig(), executable: process.execPath, prefixArgs: [mockScript] };
    const quotesSeen = new Map<string, { quoteHash: Hex; jobIdHash: Hex; firmwareHash: Hex; runId: bigint }>();
    let nextRunId = 1n;
    let sessionRunCount = 0;

    const labVerifier: LabChainVerifier = {
      getChainTime: async () => 1796503000n,
      getSession: async () => ({
        buyer: BUYER,
        available: 60_000n - BigInt(sessionRunCount) * BLE_ADV_AMOUNT,
        expiresAt: 1796506600n,
        runCount: sessionRunCount,
        liveReservations: 0,
        closed: false,
      }),
      getRun: async runId => ({ sessionId: 4n, leaseDeadline: 1796503240n, status: 1 }),
      verifyReserveTransaction: async ({ hash }) => {
        const match = [...quotesSeen.values()].find(q => hash.endsWith(q.runId.toString()));
        assert.ok(match);
        const topics = encodeEventTopics({
          abi: guardAbi,
          eventName: 'RunReserved',
          args: { runId: match.runId, sessionId: 4n, buyer: BUYER },
        }) as Hex[];
        const data = encodeAbiParameters(
          [
            { type: 'bytes32' },
            { type: 'bytes32' },
            { type: 'bytes32' },
            { type: 'bytes32' },
            { type: 'uint128' },
            { type: 'address' },
            { type: 'uint64' },
          ],
          [match.quoteHash, match.jobIdHash, match.firmwareHash, BLE_ADV_PARAMS_HASH, BLE_ADV_AMOUNT, LAB, 1796503240n],
        );
        return {
          hash,
          state: 'committed',
          receipt: { status: 1, gas_used: 100000, from: BUYER, to: GUARD, logs: [{ address: GUARD, topics, data }] },
        };
      },
    };

    const svc = createLabRunsService({
      storeDir,
      benchJobs: createBenchJobService({ storeDir, runnerConfig }),
      chain: labVerifier,
      config: { chainId: CHAIN_ID, token: TOKEN, guard: GUARD, payee: LAB, publicOrigin: 'https://bench402.kronzter.dev', source: 'fixture' },
    });
    const server = createLabHttpServer({
      runsService: svc,
      hardwareDispatchAvailable: true,
      workerAuthToken: 'worker-secret',
      buildAuthToken: 'build-secret',
    });
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));

    try {
      const addr = server.address();
      assert.ok(addr && typeof addr !== 'string');
      const localOrigin = `http://127.0.0.1:${addr.port}`;
      const routedFetch: typeof fetch = (input, init) => {
        const url = String(input).replace('https://bench402.kronzter.dev', localOrigin);
        return fetch(url, init);
      };

      const ensReader: EnsReader = {
        getChainId: async () => 11155111,
        hasReceivingAddress: async () => true,
        getEnsText: async ({ key }) =>
          key === 'agent-context'
            ? JSON.stringify({ service: 'bench402', benchId: 'bench402-01', recipe: 'ble.adv', chainId: 1413695561, token: TOKEN, guard: GUARD })
            : 'https://bench402.kronzter.dev/health',
        getEnsAddress: async () => LAB,
      };

      let failAfterReserve = false;
      let reserveCount = 0;
      const buyerChain: BuyerChainAdapter = {
        chainId: CHAIN_ID,
        buyerAddress: BUYER,
        getChainTime: async () => 1796503000n,
        getTokenDecimals: async () => 6,
        getTokenBalance: async () => 40_000n,
        getTokenAllowance: async () => 0n,
        getGuardConfig: async () => ({ token: TOKEN, lab: LAB, leaseDuration: 240n }),
        getSession: (_g, id) => labVerifier.getSession(id),
        getRun: (_g, id) => labVerifier.getRun(id),
        approveToken: async () => {
          throw Error('MCP must not approve or open sessions');
        },
        openSession: async () => {
          throw Error('MCP must not open a second session');
        },
        reserve: async (guard, quote) => {
          reserveCount += 1;
          const runId = nextRunId++;
          sessionRunCount += 1;
          const quoteHash = (await import('../src/quotes.ts')).hashQuote(CHAIN_ID, guard, quote);
          quotesSeen.set(quote.jobId, { quoteHash, jobIdHash: quote.jobId, firmwareHash: quote.firmwareHash, runId });
          const txHash = `0x${'0'.repeat(63)}${runId.toString()}`;
          if (failAfterReserve) {
            failAfterReserve = false;
            throw Error('Simulated disconnect after reserve commit');
          }
          return { hash: txHash, runId, sessionId: quote.sessionId, leaseDeadline: 1796503240n, quoteHash };
        },
        claimTimeout: async () => ({ hash: `0x${'4'.repeat(64)}` }),
        closeSession: async () => ({ hash: `0x${'5'.repeat(64)}`, returnedAmount: 20_000n }),
        simulateReserve: async guard => ({
          to: guard,
          from: BUYER,
          calldata: '0x1234' as Hex,
          blockTime: 1796503000n,
          status: 0,
          returnData: '0xcd270357' as Hex,
          decodedError: 'RunCapExceeded',
        }),
      };

      const input = new PassThrough();
      const output = new PassThrough();
      const mcp = createBuyerMcpServer({
        input,
        output,
        ensReader,
        chain: buyerChain,
        fetcher: routedFetch,
        mandate: {
          name: 'bench402.eth',
          sessionId: 4n,
          base: PINNED_EXAMPLE_BASE,
          purchaseDir: join(dir, 'mcp-purchases'),
          buildAuthToken: 'build-secret',
          policy: {
            requireContracts: true,
            expectedOrigin: 'https://bench402.kronzter.dev',
            expectedGuard: GUARD,
            expectedToken: TOKEN,
            expectedPayee: LAB,
          },
          pollIntervalMs: 5,
        },
      });
      const mcpPromise = mcp.start();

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
        for (let i = 0; i < 200; i++) {
          if (responses.length > before) return responses[responses.length - 1];
          await new Promise(r => setTimeout(r, 10));
        }
        throw Error(`Timed out waiting for MCP response to ${method}`);
      };

      const initRes = await rpc(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
      assert.equal((initRes.result as { serverInfo: { name: string } }).serverInfo.name, 'bench402-buyer-mcp');
      input.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

      const listRes = await rpc(2, 'tools/list');
      const toolNames = (listRes.result as { tools: Array<{ name: string }> }).tools.map(t => t.name);
      assert.deepEqual(toolNames, ['resolve_lab', 'precheck_firmware', 'run_on_hardware']);

      const resolvedRes = await rpc(3, 'tools/call', { name: 'resolve_lab', arguments: {} });
      const resolvedStructured = (resolvedRes.result as { structuredContent: { session: { sessionId: string; available: string } } }).structuredContent;
      assert.equal(resolvedStructured.session.sessionId, '4');
      assert.equal(resolvedStructured.session.available, '60000');

      const preEmpty = await rpc(4, 'tools/call', { name: 'precheck_firmware', arguments: { diff: '' } });
      const emptyBuild = (preEmpty.result as { structuredContent: { status: string; buildId: string; imageSha256: string } }).structuredContent;
      assert.equal(emptyBuild.status, 'ADMITTED');
      assert.equal(emptyBuild.imageSha256, emptySha);

      // Run 1: FAIL + identical retry
      const run1 = await rpc(5, 'tools/call', {
        name: 'run_on_hardware',
        arguments: { buildId: emptyBuild.buildId, jobId: 'p2-m4-mcp-fail-01' },
      });
      const r1Data = (run1.result as { structuredContent?: { runId: string; runStatus: { outcome: string } } }).structuredContent;
      assert.ok(r1Data?.runStatus, `Expected runStatus, got: ${JSON.stringify(run1)}`);
      assert.equal(r1Data.runStatus.outcome, 'FAIL');
      assert.equal(reserveCount, 1);

      const run1Retry = await rpc(6, 'tools/call', {
        name: 'run_on_hardware',
        arguments: { buildId: emptyBuild.buildId, jobId: 'p2-m4-mcp-fail-01' },
      });
      const r1RetryData = (run1Retry.result as { structuredContent: { runId: string } }).structuredContent;
      assert.equal(r1RetryData.runId, r1Data.runId);
      assert.equal(reserveCount, 1);
      assert.equal(await readFile(runCountPath, 'utf8'), '1');

      // Run 2: precheck repair, disconnect after reserve -> pending/resumable ID -> recovery without duplicate flash
      const repairDiff = [
        'diff --git a/firmware/example/main/ble_adv.c b/firmware/example/main/ble_adv.c',
        '--- a/firmware/example/main/ble_adv.c',
        '+++ b/firmware/example/main/ble_adv.c',
        '@@ -16,1 +16,2 @@ static void advertise(void)',
        '     fields.flags = BLE_HS_ADV_F_DISC_GEN | BLE_HS_ADV_F_BREDR_UNSUP;',
        '+    fields.name_is_complete = 1;',
        '',
      ].join('\n');
      const preFix = await rpc(7, 'tools/call', { name: 'precheck_firmware', arguments: { diff: repairDiff } });
      const fixBuild = (preFix.result as { structuredContent: { buildId: string; imageSha256: string } }).structuredContent;
      assert.equal(fixBuild.imageSha256, fixedSha);

      failAfterReserve = true;
      const interrupted = await rpc(8, 'tools/call', {
        name: 'run_on_hardware',
        arguments: { buildId: fixBuild.buildId, jobId: 'p2-m4-mcp-pass-02' },
      });
      const intResult = interrupted.result as { isError: boolean; structuredContent: { status: string; resumableJobId: string } };
      assert.equal(intResult.isError, true);
      assert.equal(intResult.structuredContent.status, 'pending_or_interrupted');
      assert.equal(intResult.structuredContent.resumableJobId, 'p2-m4-mcp-pass-02');

      const recovered = await rpc(9, 'tools/call', {
        name: 'run_on_hardware',
        arguments: { buildId: fixBuild.buildId, jobId: 'p2-m4-mcp-pass-02' },
      });
      const recData = (recovered.result as { structuredContent: { runStatus: { outcome: string } } }).structuredContent;
      assert.equal(recData.runStatus.outcome, 'PASS');
      assert.equal(await readFile(runCountPath, 'utf8'), '2');

      // Check zero auth token leakage across all serialized MCP responses
      const allOutput = JSON.stringify(responses);
      assert.equal(allOutput.includes('build-secret'), false);
      assert.equal(allOutput.includes('worker-secret'), false);

      input.end();
      await mcpPromise;
    } finally {
      await new Promise<void>((r, e) => server.close(err => err ? e(err) : r()));
    }

    // Actual child-process stdio spawn sanity check (initialize + tools/list)
    const childOut = await new Promise<string>((resolvePromise, reject) => {
      const child = spawn(process.execPath, ['--import', 'tsx', resolve(REPO_ROOT, 'server/src/buyer-mcp.ts')], {
        cwd: resolve(REPO_ROOT, 'server'),
        env: {
          ...process.env,
          BUYER_SESSION_ID: '4',
          BUYER_SIGNER_FILE: join(dir, 'unused-signer'),
          BENCH402_BUILD_AUTH_TOKEN: 'dummy-token',
          BENCH402_EXPECTED_ORIGIN: 'https://bench402.kronzter.dev',
          BENCH402_EXPECTED_GUARD: GUARD,
          BENCH402_EXPECTED_TOKEN: TOKEN,
          BENCH402_EXPECTED_PAYEE: LAB,
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let stdout = '';
      child.stdout.on('data', (c: Buffer) => {
        stdout += c.toString('utf8');
        if (stdout.includes('"id":2')) child.stdin.end();
      });
      child.on('error', reject);
      child.on('close', code => {
        if (code !== 0) reject(Error(`MCP stdio child exited ${code}`));
        else resolvePromise(stdout);
      });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } }) + '\n');
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
    });
    const lines = childOut.trim().split('\n').map(l => JSON.parse(l) as { id: number; result: { tools?: Array<{ name: string }> } });
    assert.equal(lines.length, 2);
    assert.deepEqual(lines[1].result.tools?.map(t => t.name), ['resolve_lab', 'precheck_firmware', 'run_on_hardware']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
