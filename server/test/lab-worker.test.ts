import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeAbiParameters, encodeEventTopics, type Address, type Hex } from 'viem';
import {
  APPROVED_HARDWARE_DIGESTS,
  FIXTURE_IMAGES,
  FIXTURE_PROFILE,
  getHardwareProfileSync,
} from '../src/bench-record.ts';
import { guardAbi } from '../src/signet.ts';
import { BLE_ADV_AMOUNT, BLE_ADV_PARAMS_HASH, buildBleAdvQuote, hashJobId } from '../src/runs-protocol.ts';
import { createLabHttpServer, createLabRunsService, type LabChainVerifier } from '../src/lab-service.ts';
import { createBenchJobService } from '../src/bench-jobs.ts';
import { createMockRunnerConfig } from '../src/bench-runner.ts';
import {
  createLabWorker,
  createRemoteLabSource,
  type WorkerChainAdapter,
  type WorkerJobBundle,
} from '../src/lab-worker.ts';
import { rehashFrozenFile } from '../src/evidence-hash.ts';
import p1Fail from '../../evidence/p1/2/jobs/p1-m2-buggy-03/result.json' with { type: 'json' };
import p1Pass from '../../evidence/p1/2/jobs/p1-m2-fixed-03/result.json' with { type: 'json' };
import p1BOut from '../../evidence/p1/2/jobs/p1-m2-b-out-01/result.json' with { type: 'json' };
import p1BPulled from '../../evidence/p1/2/jobs/p1-m2-b-pulled-02/result.json' with { type: 'json' };

const CHAIN_ID = 1413695561n;
const TOKEN = '0x1a5bb9e9a5bbafc2798252174244488252ec132e' as Address;
const GUARD = '0xef65be3595288ea84e261c83da91c860bc411094' as Address;
const LAB = '0x588311914d94e9dbef6e4d63961899ac8804dd37' as Address;
const BUYER = '0x791dac27b928c6e5d44aed88e1e47521a16f1eb4' as Address;

function makeBundle(params: {
  jobId: string;
  image: 'buggy' | 'fixed';
  runId: string;
  source: 'hardware' | 'fixture';
  record?: unknown;
  unresolved?: boolean;
}): WorkerJobBundle {
  const sha = params.source === 'hardware' ? APPROVED_HARDWARE_DIGESTS[params.image] : FIXTURE_IMAGES[params.image].admittedSha256;
  const built = buildBleAdvQuote({
    chainId: CHAIN_ID,
    guard: GUARD,
    quoteId: `0x${'11'.repeat(32)}`,
    sessionId: 1n,
    buyer: BUYER,
    jobId: params.jobId,
    firmwareSha256: sha,
    expiresAt: 1796503120n,
    payee: LAB,
  });
  return {
    quote: {
      version: 1,
      jobId: params.jobId,
      jobIdHash: built.jobIdHash,
      source: params.source,
      image: params.image,
      expectedName: 'LabSensor',
      admittedSha256: sha,
      buyer: BUYER,
      sessionId: '1',
      quoteId: built.quote.quoteId,
      quoteHash: built.quoteHash,
      expiresAt: '1796503120',
      payee: LAB,
      token: TOKEN,
      guard: GUARD,
      chainId: CHAIN_ID.toString(),
      envelope: {} as never,
      createdAt: new Date().toISOString(),
    },
    reservation: {
      version: 1,
      jobId: params.jobId,
      jobIdHash: built.jobIdHash,
      quoteHash: built.quoteHash,
      runId: params.runId,
      sessionId: '1',
      buyer: BUYER,
      reserveTx: `0x${'aa'.repeat(32)}`,
      firmwareHash: `0x${sha}`,
      paramsHash: BLE_ADV_PARAMS_HASH,
      amount: BLE_ADV_AMOUNT.toString(),
      payee: LAB,
      leaseDeadline: '1796503240',
      verifiedAt: new Date().toISOString(),
    },
    jobStatus: params.unresolved
      ? { state: 'unresolved', jobId: params.jobId, activeDispatcher: false, uncertainty: { reason: 'lost response', recordedAt: new Date().toISOString() } }
      : params.record
        ? { state: 'completed', jobId: params.jobId, activeDispatcher: false, completedAt: new Date().toISOString(), record: params.record as never }
        : { state: 'not_found', jobId: params.jobId, activeDispatcher: false },
    envelope: null,
  };
}

function makeWorkerChain(bundleRef: () => WorkerJobBundle, initialRunStatus = 1) {
  let runStatus = initialRunStatus;
  let chainTime = 1796503050n;
  const sends: Array<{ kind: 'settle' | 'refund'; runId: bigint; hash: Hex; operationId: string; outcome?: number }> = [];
  let crashNextAfterBroadcast = false;
  let pendingOp: { operationId: string; kind: 'settle' | 'refund'; runId: bigint; hash: Hex; txHash: string; outcome?: number } | null = null;

  const adapter: WorkerChainAdapter = {
    chainId: CHAIN_ID,
    labAddress: LAB,
    guardAddress: GUARD,
    tokenAddress: TOKEN,
    getChainTime: async () => chainTime,
    getRun: async () => ({ sessionId: 1n, leaseDeadline: 1796503240n, status: runStatus }),
    verifyReserveTransaction: async (txHash) => {
      const b = bundleRef();
      const topics = encodeEventTopics({
        abi: guardAbi,
        eventName: 'RunReserved',
        args: { runId: BigInt(b.reservation!.runId), sessionId: 1n, buyer: BUYER },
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
        [
          b.quote!.quoteHash,
          b.quote!.jobIdHash,
          b.reservation!.firmwareHash,
          BLE_ADV_PARAMS_HASH,
          BLE_ADV_AMOUNT,
          LAB,
          1796503240n,
        ],
      );
      return {
        hash: txHash,
        state: 'committed',
        receipt: { status: 1, gas_used: 120000, from: BUYER, to: GUARD, logs: [{ address: GUARD, topics, data }] },
      };
    },
    settle: async ({ runId, outcome, evidenceHash, operationId }) => {
      sends.push({ kind: 'settle', runId, outcome, hash: evidenceHash, operationId });
      const txHash = `0x${'cc'.repeat(32)}`;
      runStatus = 2;
      pendingOp = { operationId, kind: 'settle', runId, outcome, hash: evidenceHash, txHash };
      if (crashNextAfterBroadcast) {
        crashNextAfterBroadcast = false;
        throw Error('Simulated crash after broadcast before acknowledgement');
      }
      pendingOp = null;
      return { hash: txHash, state: 'committed', explorer: `https://signet.tachibtcscan.com/tx/${txHash}` };
    },
    refund: async ({ runId, reasonHash, operationId }) => {
      sends.push({ kind: 'refund', runId, hash: reasonHash, operationId });
      const txHash = `0x${'dd'.repeat(32)}`;
      runStatus = 3;
      pendingOp = { operationId, kind: 'refund', runId, hash: reasonHash, txHash };
      if (crashNextAfterBroadcast) {
        crashNextAfterBroadcast = false;
        throw Error('Simulated crash after broadcast before acknowledgement');
      }
      pendingOp = null;
      return { hash: txHash, state: 'committed', explorer: `https://signet.tachibtcscan.com/tx/${txHash}` };
    },
    reconcileOperation: async (operationId) => {
      if (!pendingOp || pendingOp.operationId !== operationId) {
        throw Error(`No pending operation ${operationId}`);
      }
      const op = pendingOp;
      pendingOp = null;
      return { hash: op.txHash, state: 'committed', explorer: `https://signet.tachibtcscan.com/tx/${op.txHash}` };
    },
  };

  return {
    adapter,
    sends,
    setRunStatus: (s: number) => { runStatus = s; },
    setChainTime: (t: bigint) => { chainTime = t; },
    crashOnceAfterBroadcast: () => { crashNextAfterBroadcast = true; },
  };
}

test('internal endpoints enforce bearer auth and remote source requires https unless localhost allowed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bench402-internal-auth-'));
  try {
    const storeDir = join(dir, 'store');
    const mockChain: LabChainVerifier = {
      getChainTime: async () => 1796503000n,
      getSession: async () => ({ buyer: BUYER, available: 60000n, expiresAt: 1796509000n, runCount: 0, liveReservations: 0, closed: false }),
      getRun: async () => ({ sessionId: 1n, leaseDeadline: 1796503240n, status: 1 }),
      verifyReserveTransaction: async () => ({ hash: '0x0', state: 'committed', receipt: { status: 1, gas_used: 1, logs: [] } }),
    };
    const runsService = createLabRunsService({
      storeDir,
      benchJobs: createBenchJobService({ storeDir, runnerConfig: createMockRunnerConfig() }),
      chain: mockChain,
      config: { chainId: CHAIN_ID, token: TOKEN, guard: GUARD, payee: LAB, publicOrigin: 'https://bench402.kronzter.dev', source: 'fixture' },
    });
    const server = createLabHttpServer({ runsService, workerAuthToken: 'secret-worker-token' });
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    try {
      const unauth = await fetch(`http://127.0.0.1:${port}/internal/jobs`);
      assert.equal(unauth.status, 401);
      const authOk = await fetch(`http://127.0.0.1:${port}/internal/jobs`, {
        headers: { authorization: 'Bearer secret-worker-token' },
      });
      assert.equal(authOk.status, 200);

      assert.throws(
        () => createRemoteLabSource({ baseUrl: 'http://remote.example', authToken: 'secret-worker-token' }),
        /HTTPS/i,
      );
      const remote = createRemoteLabSource({
        baseUrl: `http://127.0.0.1:${port}`,
        authToken: 'secret-worker-token',
        allowInsecureLocalhost: true,
      });
      assert.deepEqual(await remote.listBoundJobs(), []);
    } finally {
      await new Promise<void>((r, e) => server.close(err => err ? e(err) : r()));
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('worker settles P1 FAIL/PASS, refunds INFRA_ERROR and unhonorable slots, suspends unresolved/malformed, recovers crash without double send, and respects competing timeout', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bench402-worker-'));
  try {
    const profile = getHardwareProfileSync();

    // 1) P1 FAIL settle + duplicate worker pickup -> 1 send, rehash matches frozen evidence
    let currentBundle = makeBundle({ jobId: p1Fail.jobId, image: 'buggy', runId: '1', source: 'hardware', record: p1Fail });
    const published: Array<{ jobId: string; env: Record<string, unknown> }> = [];
    const chain1 = makeWorkerChain(() => currentBundle);
    const worker1 = createLabWorker({
      workerDir: join(dir, 'w1'),
      profile,
      chain: chain1.adapter,
      source: {
        listBoundJobs: async () => [{ jobId: p1Fail.jobId, runId: '1', sessionId: '1', settled: false }],
        getJobBundle: async () => currentBundle,
        publishEnvelope: async (jobId, env) => { published.push({ jobId, env }); },
      },
    });
    const res1 = await worker1.processJob(p1Fail.jobId);
    assert.equal(res1.action, 'settled');
    assert.equal(res1.outcome, 'FAIL');
    assert.equal(chain1.sends.length, 1);
    assert.equal(chain1.sends[0].outcome, 2);
    const dup1 = await worker1.processJob(p1Fail.jobId);
    assert.equal(dup1.action, 'already-settled');
    assert.equal(chain1.sends.length, 1);
    const rehashed = await rehashFrozenFile(join(dir, 'w1', `${p1Fail.jobId}.evidence.frozen.json`));
    assert.equal(rehashed.hash, chain1.sends[0].hash);

    // 2) P1 PASS settle -> outcome 1
    currentBundle = makeBundle({ jobId: p1Pass.jobId, image: 'fixed', runId: '2', source: 'hardware', record: p1Pass });
    const chain2 = makeWorkerChain(() => currentBundle);
    const worker2 = createLabWorker({
      workerDir: join(dir, 'w2'),
      profile,
      chain: chain2.adapter,
      source: {
        listBoundJobs: async () => [],
        getJobBundle: async () => currentBundle,
        publishEnvelope: async () => {},
      },
    });
    const res2 = await worker2.processJob(p1Pass.jobId);
    assert.equal(res2.action, 'settled');
    assert.equal(res2.outcome, 'PASS');
    assert.equal(chain2.sends[0].outcome, 1);

    // 3) P1 INFRA_ERROR (B out & B pulled) -> automatic refund
    for (const infraRec of [p1BOut, p1BPulled]) {
      currentBundle = makeBundle({ jobId: infraRec.jobId, image: 'buggy', runId: '3', source: 'hardware', record: infraRec });
      const chainInfra = makeWorkerChain(() => currentBundle);
      const wInfra = createLabWorker({
        workerDir: join(dir, `w-${infraRec.jobId}`),
        profile,
        chain: chainInfra.adapter,
        source: {
          listBoundJobs: async () => [],
          getJobBundle: async () => currentBundle,
          publishEnvelope: async () => {},
        },
      });
      const rInfra = await wInfra.processJob(infraRec.jobId);
      assert.equal(rInfra.action, 'refunded');
      assert.equal(chainInfra.sends.length, 1);
      assert.equal(chainInfra.sends[0].kind, 'refund');
    }

    // 4) Unresolved job and malformed record suspend with ZERO money calls
    currentBundle = makeBundle({ jobId: 'p1-m2-unresolved-01', image: 'buggy', runId: '4', source: 'hardware', unresolved: true });
    const chainSusp = makeWorkerChain(() => currentBundle);
    const wSusp = createLabWorker({
      workerDir: join(dir, 'w-susp'),
      profile,
      chain: chainSusp.adapter,
      source: { listBoundJobs: async () => [], getJobBundle: async () => currentBundle, publishEnvelope: async () => {} },
    });
    assert.equal((await wSusp.processJob('p1-m2-unresolved-01')).action, 'suspended');
    assert.equal(chainSusp.sends.length, 0);

    const malformed = structuredClone(p1Fail);
    malformed.capture.primaryPackets[0].payloadHex = 'zz';
    currentBundle = makeBundle({ jobId: p1Fail.jobId, image: 'buggy', runId: '5', source: 'hardware', record: malformed });
    assert.equal((await wSusp.processJob(p1Fail.jobId)).action, 'suspended');
    assert.equal(chainSusp.sends.length, 0);

    // 5) Crash between broadcast and acknowledgement -> reconcile original operationId, 0 second send
    currentBundle = makeBundle({ jobId: p1Fail.jobId, image: 'buggy', runId: '6', source: 'hardware', record: p1Fail });
    const chainCrash = makeWorkerChain(() => currentBundle);
    chainCrash.crashOnceAfterBroadcast();
    const wCrash = createLabWorker({
      workerDir: join(dir, 'w-crash'),
      profile,
      chain: chainCrash.adapter,
      source: { listBoundJobs: async () => [], getJobBundle: async () => currentBundle, publishEnvelope: async () => {} },
    });
    await assert.rejects(wCrash.processJob(p1Fail.jobId), /Simulated crash/);
    assert.equal(chainCrash.sends.length, 1);
    const recovered = await wCrash.processJob(p1Fail.jobId);
    assert.equal(recovered.action, 'settled');
    assert.equal(chainCrash.sends.length, 1); // ZERO duplicate sends!

    // 6) Competing timeout already claimed on-chain (status === 4) -> worker does ZERO duplicate refund/settle transfers
    currentBundle = makeBundle({ jobId: p1BOut.jobId, image: 'buggy', runId: '7', source: 'hardware', record: p1BOut });
    const chainTimeout = makeWorkerChain(() => currentBundle, 4);
    const wTimeout = createLabWorker({
      workerDir: join(dir, 'w-timeout'),
      profile,
      chain: chainTimeout.adapter,
      source: { listBoundJobs: async () => [], getJobBundle: async () => currentBundle, publishEnvelope: async () => {} },
    });
    const tRes = await wTimeout.processJob(p1BOut.jobId);
    assert.equal(tRes.action, 'already-terminal');
    assert.equal(chainTimeout.sends.length, 0);

    // 7) Known inability to honor reservation -> automatic refund
    currentBundle = makeBundle({ jobId: 'p2-m3-unhonorable-01', image: 'buggy', runId: '8', source: 'hardware' });
    const chainUnhonor = makeWorkerChain(() => currentBundle, 1);
    const wUnhonor = createLabWorker({
      workerDir: join(dir, 'w-unhonor'),
      profile,
      chain: chainUnhonor.adapter,
      source: { listBoundJobs: async () => [], getJobBundle: async () => currentBundle, publishEnvelope: async () => {} },
    });
    const rUnhonor = await wUnhonor.refundUnhonorableReservation('p2-m3-unhonorable-01', 'BENCH_UNAVAILABLE_AFTER_RESERVE', 'Scanner disconnected before dispatch');
    assert.equal(rUnhonor.action, 'refunded');
    assert.equal(chainUnhonor.sends.length, 1);

    // 8) Dispatch failure (BENCH_BUSY) in bundle automatically triggers refund once + transient publishEnvelope error retries safely
    let publishFailures = 1;
    let publishedCount = 0;
    currentBundle = {
      ...makeBundle({ jobId: 'p2-m3-dispatch-busy-01', image: 'buggy', runId: '9', source: 'hardware' }),
      dispatchFailure: {
        version: 1,
        jobId: 'p2-m3-dispatch-busy-01',
        state: 'busy',
        code: 'BENCH_BUSY',
        detail: 'Another job held bench',
        recordedAt: '2026-12-05T22:00:00.000Z',
      },
    };
    const chainBusy = makeWorkerChain(() => currentBundle, 1);
    const wBusy = createLabWorker({
      workerDir: join(dir, 'w-busy'),
      profile,
      chain: chainBusy.adapter,
      source: {
        listBoundJobs: async () => [],
        getJobBundle: async () => currentBundle,
        publishEnvelope: async () => {
          if (publishFailures > 0) {
            publishFailures -= 1;
            throw Error('Simulated transient publish failure');
          }
          publishedCount += 1;
        },
      },
    });
    await assert.rejects(wBusy.processJob('p2-m3-dispatch-busy-01'), /Simulated transient publish failure/);
    assert.equal(chainBusy.sends.length, 1);
    const retryPublish = await wBusy.processJob('p2-m3-dispatch-busy-01');
    assert.equal(retryPublish.action, 'refunded');
    assert.equal(chainBusy.sends.length, 1); // no second tx!
    assert.equal(publishedCount, 1);
    const settledAfterPublish = await wBusy.processJob('p2-m3-dispatch-busy-01');
    assert.equal(settledAfterPublish.action, 'already-settled');
    assert.equal(publishedCount, 1);

    // 9) Built-image job settlement binds buildRecord + imageSha256 and refuses mismatched buildRecord
    const builtSha = 'f'.repeat(64);
    const builtBuild = {
      buildId: 'build-8354774b399a-e3b0c44298fc1c14',
      base: '8354774b399a10b85958f195bffe9b5774083665',
      diffSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    };
    const builtQuote = buildBleAdvQuote({
      chainId: CHAIN_ID,
      guard: GUARD,
      quoteId: `0x${'22'.repeat(32)}`,
      sessionId: 1n,
      buyer: BUYER,
      jobId: 'p2-m4-built-worker-01',
      firmwareSha256: builtSha,
      expiresAt: 1796503120n,
      payee: LAB,
    });
    const builtBundle: WorkerJobBundle = {
      quote: {
        version: 1,
        jobId: 'p2-m4-built-worker-01',
        jobIdHash: builtQuote.jobIdHash,
        source: 'hardware',
        image: 'built',
        build: builtBuild,
        expectedName: 'LabSensor',
        admittedSha256: builtSha,
        buyer: BUYER,
        sessionId: '1',
        quoteId: builtQuote.quote.quoteId,
        quoteHash: builtQuote.quoteHash,
        expiresAt: '1796503120',
        payee: LAB,
        token: TOKEN,
        guard: GUARD,
        chainId: CHAIN_ID.toString(),
        envelope: {} as never,
        createdAt: '2026-12-06T00:00:00.000Z',
      },
      buildRecord: {
        ...builtBuild,
        status: 'ADMITTED',
        imageSha256: builtSha,
      },
      reservation: {
        version: 1,
        jobId: 'p2-m4-built-worker-01',
        jobIdHash: builtQuote.jobIdHash,
        quoteHash: builtQuote.quoteHash,
        runId: '10',
        sessionId: '1',
        buyer: BUYER,
        reserveTx: `0x${'33'.repeat(32)}`,
        firmwareHash: `0x${builtSha}`,
        paramsHash: BLE_ADV_PARAMS_HASH,
        amount: BLE_ADV_AMOUNT.toString(),
        payee: LAB,
        leaseDeadline: '1796503240',
        verifiedAt: '2026-12-06T00:00:05.000Z',
      },
      jobStatus: {
        state: 'completed',
        jobId: 'p2-m4-built-worker-01',
        activeDispatcher: false,
        completedAt: '2026-12-06T00:00:45.000Z',
        record: {
          ...p1Pass,
          source: 'hardware',
          jobId: 'p2-m4-built-worker-01',
          flashedSha256: builtSha,
          boards: {
            benchId: 'bench402-01',
            dutSerialId: '48A03DE15D6DEF1196E7CEA7C169B110',
            instrumentSerialId: '1E368FA51D6DEF11A650CDA7C169B110',
            dutAddress: '94:A9:90:1C:80:52',
          },
        } as unknown as import('../src/bench-record.ts').BenchPassRecord,
      },
      envelope: null,
    };
    const chainBuilt = makeWorkerChain(() => builtBundle, 1);
    const wBuilt = createLabWorker({
      workerDir: join(dir, 'w-built'),
      profile,
      chain: chainBuilt.adapter,
      source: { listBoundJobs: async () => [], getJobBundle: async () => builtBundle, publishEnvelope: async () => {} },
    });
    const builtSettled = await wBuilt.processJob('p2-m4-built-worker-01');
    assert.equal(builtSettled.action, 'settled');
    assert.equal(builtSettled.outcome, 'PASS');

    // Mismatched buildRecord digest suspends settlement
    const badBuiltBundle: WorkerJobBundle = {
      ...builtBundle,
      quote: { ...builtBundle.quote!, jobId: 'p2-m4-built-worker-bad' },
      buildRecord: { ...builtBundle.buildRecord!, imageSha256: '1'.repeat(64) },
    };
    const wBuiltBad = createLabWorker({
      workerDir: join(dir, 'w-built-bad'),
      profile,
      chain: chainBuilt.adapter,
      source: { listBoundJobs: async () => [], getJobBundle: async () => badBuiltBundle, publishEnvelope: async () => {} },
    });
    const badRes = await wBuiltBad.processJob('p2-m4-built-worker-bad');
    assert.equal(badRes.action, 'suspended');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
