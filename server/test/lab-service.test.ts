import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeAbiParameters, encodeEventTopics, keccak256, toHex, type Address, type Hex } from 'viem';
import { createBenchJobService } from '../src/bench-jobs.ts';
import { createMockRunnerConfig } from '../src/bench-runner.ts';
import { FIXTURE_IMAGES } from '../src/bench-record.ts';
import { guardAbi } from '../src/signet.ts';
import {
  BLE_ADV_AMOUNT,
  BLE_ADV_PARAMS_HASH,
  encodePaymentHeader,
  hashJobId,
  verify402EnvelopeAgainstQuote,
} from '../src/runs-protocol.ts';
import { createLabHttpServer, createLabRunsService, type LabChainVerifier } from '../src/lab-service.ts';
import failFixture from '../../schema/fixtures/bench-fail.json' with { type: 'json' };

const CHAIN_ID = 1413695561n;
const TOKEN = '0x1a5bb9e9a5bbafc2798252174244488252ec132e' as Address;
const GUARD = '0xef65be3595288ea84e261c83da91c860bc411094' as Address;
const LAB = '0x588311914d94e9dbef6e4d63961899ac8804dd37' as Address;
const BUYER = '0x791dac27b928c6e5d44aed88e1e47521a16f1eb4' as Address;
const BUYER2 = '0x2222222222222222222222222222222222222222' as Address;
const ORIGIN = 'https://bench402.kronzter.dev';

async function makeCountedMockScript(dir: string, options?: { healthStatus?: 'READY' | 'UNAVAILABLE'; delayMs?: number }) {
  const countPath = join(dir, 'exec-count.txt');
  const scriptPath = join(dir, 'counted-mock.mjs');
  await writeFile(countPath, '0');
  await writeFile(
    scriptPath,
    `
    import { readFileSync, writeFileSync } from 'node:fs';
    const args = process.argv.slice(2);
    if (args[0] === 'health') {
      process.stdout.write(JSON.stringify({
        version: 1, source: 'fixture', command: 'health', status: ${JSON.stringify(options?.healthStatus ?? 'READY')}, benchId: 'bench402-fixture-01'
      }) + '\\n');
      process.exit(0);
    }
    if (args[0] !== 'run') process.exit(2);
    const n = Number(readFileSync(${JSON.stringify(countPath)}, 'utf8')) + 1;
    writeFileSync(${JSON.stringify(countPath)}, String(n));
    const jobId = args[args.indexOf('--job') + 1];
    const tpl = ${JSON.stringify(failFixture)};
    const delay = ${options?.delayMs ?? 0};
    setTimeout(() => {
      process.stdout.write(JSON.stringify({ ...tpl, jobId }) + '\\n');
      process.exit(0);
    }, delay);
    `,
    { mode: 0o755 },
  );
  return {
    countPath,
    scriptPath,
    readCount: async () => Number((await readFile(countPath, 'utf8')).trim()),
  };
}

function makeChainMock(state: {
  chainTime: bigint;
  sessionBuyer?: Address;
  sessionAvailable?: bigint;
  sessionRunCount?: number;
  sessionClosed?: boolean;
  sessionExpiresAt?: bigint;
  txState?: string;
  txStatus?: 0 | 1;
  txFrom?: Address;
  txTo?: Address;
  emitGuard?: Address;
  runSessionId?: bigint;
  runLeaseDeadline?: bigint;
  runStatus?: number;
  reservedOverride?: Partial<{
    runId: bigint;
    sessionId: bigint;
    buyer: Address;
    quoteHash: Hex;
    jobId: Hex;
    firmwareHash: Hex;
    paramsHash: Hex;
    amount: bigint;
    payee: Address;
    leaseDeadline: bigint;
  }>;
}): {
  verifier: LabChainVerifier;
  setLastQuote: (quoteHash: Hex, jobId: string, firmwareHash: Hex) => void;
} {
  let boundQuoteHash = ('0x' + '00'.repeat(32)) as Hex;
  let boundJobIdHash = ('0x' + '00'.repeat(32)) as Hex;
  let boundFwHash = ('0x' + '00'.repeat(32)) as Hex;

  const verifier: LabChainVerifier = {
    async getChainTime() {
      return state.chainTime;
    },
    async getSession(sessionId: bigint) {
      assert.ok(sessionId >= 1n);
      return {
        buyer: state.sessionBuyer ?? (sessionId === 2n ? BUYER2 : BUYER),
        available: state.sessionAvailable ?? 60_000n,
        expiresAt: state.sessionExpiresAt ?? state.chainTime + 3600n,
        runCount: state.sessionRunCount ?? 0,
        liveReservations: 0,
        closed: state.sessionClosed ?? false,
      };
    },
    async getRun(runId: bigint) {
      assert.ok(runId >= 1n);
      return {
        sessionId: state.runSessionId ?? 1n,
        leaseDeadline: state.runLeaseDeadline ?? state.chainTime + 240n,
        status: state.runStatus ?? 1,
      };
    },
    async verifyReserveTransaction(params) {
      if ((state.txState ?? 'committed') !== 'committed') {
        throw Error('Transaction pending reconciliation: require committed transaction');
      }
      if ((state.txStatus ?? 1) !== 1) {
        throw Error('Transaction execution failed');
      }
      if ((state.txFrom ?? BUYER).toLowerCase() !== params.expectedBuyer.toLowerCase()) {
        throw Error('Transaction sender mismatch');
      }
      if ((state.txTo ?? GUARD).toLowerCase() !== params.guard.toLowerCase()) {
        throw Error('Transaction contract mismatch');
      }
      const runId = state.reservedOverride?.runId ?? 1n;
      const sessionId = state.reservedOverride?.sessionId ?? 1n;
      const buyer = state.reservedOverride?.buyer ?? BUYER;
      const leaseDeadline = state.reservedOverride?.leaseDeadline ?? state.chainTime + 240n;
      const topics = encodeEventTopics({
        abi: guardAbi,
        eventName: 'RunReserved',
        args: { runId, sessionId, buyer },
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
          state.reservedOverride?.quoteHash ?? boundQuoteHash,
          state.reservedOverride?.jobId ?? boundJobIdHash,
          state.reservedOverride?.firmwareHash ?? boundFwHash,
          state.reservedOverride?.paramsHash ?? BLE_ADV_PARAMS_HASH,
          state.reservedOverride?.amount ?? BLE_ADV_AMOUNT,
          state.reservedOverride?.payee ?? LAB,
          leaseDeadline,
        ],
      );
      const emitter = state.emitGuard ?? GUARD;
      return {
        hash: params.hash,
        state: 'committed',
        receipt: {
          status: 1 as const,
          gas_used: 150000,
          from: state.txFrom ?? BUYER,
          to: state.txTo ?? GUARD,
          logs: [{ address: emitter, topics, data }],
        },
      };
    },
  };
  return {
    verifier,
    setLastQuote(quoteHash: Hex, jobId: string, firmwareHash: Hex) {
      boundQuoteHash = quoteHash;
      boundJobIdHash = hashJobId(jobId);
      boundFwHash = firmwareHash;
    },
  };
}

test('POST /runs rejects bad requests, unavailable bench, and competing buyers before payment, and recovers after quote slot expiry', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bench402-lab-quote-'));
  try {
    const unavailableMock = await makeCountedMockScript(dir, { healthStatus: 'UNAVAILABLE' });
    const chain = makeChainMock({ chainTime: 1796503000n });
    const unavailSvc = createLabRunsService({
      storeDir: join(dir, 'store-unavail'),
      benchJobs: createBenchJobService({
        storeDir: join(dir, 'store-unavail'),
        runnerConfig: { ...createMockRunnerConfig(), executable: process.execPath, prefixArgs: [unavailableMock.scriptPath] },
      }),
      chain: chain.verifier,
      config: { chainId: CHAIN_ID, token: TOKEN, guard: GUARD, payee: LAB, publicOrigin: ORIGIN, source: 'fixture' },
    });
    const unavailRes = await unavailSvc.handlePostRuns({ buyer: BUYER, sessionId: '1', image: 'buggy', expectedName: 'LabSensor', jobId: 'p2-m3-q-unavail' });
    assert.equal(unavailRes.status, 503);
    assert.equal(await unavailableMock.readCount(), 0);

    const mock = await makeCountedMockScript(dir, { healthStatus: 'READY' });
    const storeDir = join(dir, 'store');
    const runnerConfig = { ...createMockRunnerConfig(), executable: process.execPath, prefixArgs: [mock.scriptPath] };
    const svc = createLabRunsService({
      storeDir,
      benchJobs: createBenchJobService({ storeDir, runnerConfig }),
      chain: chain.verifier,
      config: { chainId: CHAIN_ID, token: TOKEN, guard: GUARD, payee: LAB, publicOrigin: ORIGIN, source: 'fixture' },
    });

    // Reject unknown image, mismatched digest, uppercase jobId, non-LabSensor name
    assert.equal((await svc.handlePostRuns({ buyer: BUYER, sessionId: '1', image: 'evil', expectedName: 'LabSensor' })).status, 400);
    assert.equal((await svc.handlePostRuns({ buyer: BUYER, sessionId: '1', image: 'buggy', expectedName: 'OtherName' })).status, 400);
    assert.equal((await svc.handlePostRuns({ buyer: BUYER, sessionId: '1', image: 'buggy', expectedName: 'LabSensor', jobId: 'UpperCase' })).status, 400);
    assert.equal((await svc.handlePostRuns({ buyer: BUYER, sessionId: '1', image: 'buggy', expectedName: 'LabSensor', firmwareSha256: 'ff'.repeat(32) })).status, 400);

    // Valid quote issues 402 and locks slot for BUYER
    const q1 = await svc.handlePostRuns({ buyer: BUYER, sessionId: '1', image: 'buggy', expectedName: 'LabSensor', jobId: 'p2-m3-slot-01' });
    assert.equal(q1.status, 402);
    const verified = verify402EnvelopeAgainstQuote(q1.body, {
      expectedResource: `${ORIGIN}/runs`,
      expectedPayee: LAB,
      expectedToken: TOKEN,
      expectedGuard: GUARD,
      expectedChainId: CHAIN_ID,
      expectedBuyer: BUYER,
      expectedSessionId: 1n,
      expectedJobId: 'p2-m3-slot-01',
      expectedFirmwareSha256: FIXTURE_IMAGES.buggy.admittedSha256,
      expectedName: 'LabSensor',
      currentChainTime: 1796503000n,
    });
    assert.equal(verified.jobId, 'p2-m3-slot-01');

    // Competing buyer blocked while slot active
    const comp = await svc.handlePostRuns({ buyer: BUYER2, sessionId: '2', image: 'buggy', expectedName: 'LabSensor', jobId: 'p2-m3-slot-02' });
    assert.equal(comp.status, 409);

    // Same jobId with changed terms blocked
    const changed = await svc.handlePostRuns({ buyer: BUYER, sessionId: '1', image: 'fixed', expectedName: 'LabSensor', jobId: 'p2-m3-slot-01' });
    assert.equal(changed.status, 409);

    // After slot expires on chain time, competing buyer can claim slot
    chain.verifier.getChainTime = async () => 1796503200n;
    const q2 = await svc.handlePostRuns({ buyer: BUYER2, sessionId: '2', image: 'buggy', expectedName: 'LabSensor', jobId: 'p2-m3-slot-02' });
    assert.equal(q2.status, 402);
    assert.equal(await mock.readCount(), 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('POST /runs paid retry rejects every bad proof with 0 runner executions, executes once on valid + duplicate delivery, and survives restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bench402-lab-pay-'));
  try {
    const mock = await makeCountedMockScript(dir, { healthStatus: 'READY', delayMs: 50 });
    const storeDir = join(dir, 'store');
    const runnerConfig = { ...createMockRunnerConfig(), executable: process.execPath, prefixArgs: [mock.scriptPath] };
    const state: Parameters<typeof makeChainMock>[0] = {
      chainTime: 1796503000n,
      runStatus: 1,
      runLeaseDeadline: 1796503240n,
    };
    const chain = makeChainMock(state);
    const makeSvc = () =>
      createLabRunsService({
        storeDir,
        benchJobs: createBenchJobService({ storeDir, runnerConfig }),
        chain: chain.verifier,
        config: {
          chainId: CHAIN_ID,
          token: TOKEN,
          guard: GUARD,
          payee: LAB,
          publicOrigin: ORIGIN,
          source: 'fixture',
          minRemainingLeaseSeconds: 120,
        },
      });

    let svc = makeSvc();
    const server = createLabHttpServer({ runsService: svc, hardwareDispatchAvailable: true });
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // Request 402 quote
      const quoteRes = await fetch(`${baseUrl}/runs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ buyer: BUYER, sessionId: '1', image: 'buggy', expectedName: 'LabSensor', jobId: 'p2-m3-pay-01' }),
      });
      assert.equal(quoteRes.status, 402);
      const quoteEnv = await quoteRes.json();
      const verified = verify402EnvelopeAgainstQuote(quoteEnv, {
        expectedResource: `${ORIGIN}/runs`,
        expectedPayee: LAB,
        expectedToken: TOKEN,
        expectedGuard: GUARD,
        expectedChainId: CHAIN_ID,
        expectedBuyer: BUYER,
        expectedSessionId: 1n,
        expectedJobId: 'p2-m3-pay-01',
        expectedFirmwareSha256: FIXTURE_IMAGES.buggy.admittedSha256,
        expectedName: 'LabSensor',
        currentChainTime: 1796503000n,
      });
      chain.setLastQuote(verified.quoteHash, 'p2-m3-pay-01', verified.quote.firmwareHash);

      const validTx = ('0x' + 'aa'.repeat(32)) as Hex;
      const validHeader = encodePaymentHeader({
        reserveTx: validTx,
        runId: '1',
        sessionId: '1',
        quoteHash: verified.quoteHash,
        jobId: 'p2-m3-pay-01',
      });

      // Rejected proofs (0 runner executions for every single one!)
      const badCases: Array<{ label: string; header: string; mutate?: () => void; restore?: () => void }> = [
        { label: 'malformed header', header: 'bad-header' },
        {
          label: 'unknown job',
          header: encodePaymentHeader({ reserveTx: validTx, runId: '1', sessionId: '1', quoteHash: verified.quoteHash, jobId: 'p2-m3-unknown' }),
        },
        {
          label: 'uncommitted tx',
          header: validHeader,
          mutate: () => { state.txState = 'pending'; },
          restore: () => { state.txState = 'committed'; },
        },
        {
          label: 'failed tx',
          header: validHeader,
          mutate: () => { state.txStatus = 0; },
          restore: () => { state.txStatus = 1; },
        },
        {
          label: 'wrong sender',
          header: validHeader,
          mutate: () => { state.txFrom = BUYER2; },
          restore: () => { state.txFrom = BUYER; },
        },
        {
          label: 'wrong emitting guard',
          header: validHeader,
          mutate: () => { state.emitGuard = BUYER2; },
          restore: () => { state.emitGuard = GUARD; },
        },
        {
          label: 'mutated firmwareHash in event',
          header: validHeader,
          mutate: () => { state.reservedOverride = { firmwareHash: ('0x' + 'cc'.repeat(32)) as Hex }; },
          restore: () => { state.reservedOverride = undefined; },
        },
        {
          label: 'runs(runId) not reserved',
          header: validHeader,
          mutate: () => { state.runStatus = 2; },
          restore: () => { state.runStatus = 1; },
        },
        {
          label: 'stale proof insufficient lease time',
          header: validHeader,
          mutate: () => { state.runLeaseDeadline = state.chainTime + 60n; },
          restore: () => { state.runLeaseDeadline = state.chainTime + 240n; },
        },
      ];

      for (const c of badCases) {
        c.mutate?.();
        const r = await fetch(`${baseUrl}/runs`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-payment': c.header },
          body: JSON.stringify({ jobId: 'p2-m3-pay-01' }),
        });
        assert.ok(r.status >= 400 && r.status < 500, `${c.label} expected 4xx, got ${r.status}`);
        c.restore?.();
      }
      assert.equal(await mock.readCount(), 0);

      // Valid paid retry + duplicate delivery simultaneously -> only ONE execution
      const [pay1, pay2] = await Promise.all([
        fetch(`${baseUrl}/runs`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-payment': validHeader },
          body: JSON.stringify({ jobId: 'p2-m3-pay-01' }),
        }),
        fetch(`${baseUrl}/runs`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-payment': validHeader },
          body: JSON.stringify({ jobId: 'p2-m3-pay-01' }),
        }),
      ]);
      assert.ok([200, 202].includes(pay1.status));
      assert.ok([200, 202].includes(pay2.status));

      // Wait for completion via GET /runs/:jobId
      let statusBody: Record<string, unknown> | null = null;
      for (let i = 0; i < 40; i++) {
        const sRes = await fetch(`${baseUrl}/runs/p2-m3-pay-01`);
        assert.equal(sRes.status, 200);
        const body = await sRes.json() as Record<string, unknown>;
        if (body.status === 'completed') {
          statusBody = body;
          break;
        }
        await new Promise(r => setTimeout(r, 25));
      }
      assert.ok(statusBody);
      assert.equal(statusBody.outcome, 'FAIL');
      assert.equal(JSON.stringify(statusBody).includes('imagePath'), false);
      assert.equal(await mock.readCount(), 1);

      // Same proof cannot be reused for another job, and different reservation cannot overwrite this job
      const qOther = await svc.handlePostRuns({ buyer: BUYER, sessionId: '1', image: 'buggy', expectedName: 'LabSensor', jobId: 'p2-m3-pay-02' });
      assert.equal(qOther.status, 402);
      const replayOnOther = await svc.handlePostRuns(
        { jobId: 'p2-m3-pay-02' },
        encodePaymentHeader({ reserveTx: validTx, runId: '1', sessionId: '1', quoteHash: (qOther.body as { accepts: Array<{ extra: { quoteHash: Hex } }> }).accepts[0].extra.quoteHash, jobId: 'p2-m3-pay-02' }),
      );
      assert.equal(replayOnOther.status, 409);

      const differentResForJob1 = await svc.handlePostRuns(
        { jobId: 'p2-m3-pay-01' },
        encodePaymentHeader({ reserveTx: ('0x' + 'bb'.repeat(32)) as Hex, runId: '2', sessionId: '1', quoteHash: verified.quoteHash, jobId: 'p2-m3-pay-01' }),
      );
      assert.equal(differentResForJob1.status, 409);
      assert.equal(await mock.readCount(), 1);
    } finally {
      await new Promise<void>((r, e) => server.close(err => err ? e(err) : r()));
    }

    // Restart service against same storeDir -> GET /runs/:jobId and duplicate retry remain 1 execution
    svc = makeSvc();
    const afterRestartStatus = await svc.handleGetRun('p2-m3-pay-01');
    assert.equal(afterRestartStatus.status, 200);
    assert.equal((afterRestartStatus.body as { status: string }).status, 'completed');
    const afterRestartRetry = await svc.handlePostRuns(
      { jobId: 'p2-m3-pay-01' },
      encodePaymentHeader({ reserveTx: ('0x' + 'aa'.repeat(32)) as Hex, runId: '1', sessionId: '1', quoteHash: ('0x' + '00'.repeat(32)) as Hex, jobId: 'p2-m3-pay-01' }),
    );
    // Notice: quoteHash mismatch with persisted quote is rejected (400/409), while matching quoteHash + tx replays 200 with 0 executions!
    assert.ok([400, 409].includes(afterRestartRetry.status));
    assert.equal(await mock.readCount(), 1);

    // Hardware-configured lab rejects fixture-source quotes/records
    const hwStore = join(dir, 'hw-store');
    const hwProfile = {
      source: 'hardware' as const,
      benchId: 'bench402-01',
      dutSerialId: 'dut-1',
      instrumentSerialId: 'inst-1',
      dutAddress: 'AA:BB:CC:DD:EE:FF',
      windowMs: 5000,
    };
    const hwRunner = { ...createMockRunnerConfig(), executable: process.execPath, prefixArgs: [mock.scriptPath], profile: hwProfile };
    const hwSvc = createLabRunsService({
      storeDir: hwStore,
      benchJobs: createBenchJobService({ storeDir: hwStore, runnerConfig: hwRunner }),
      chain: chain.verifier,
      config: { chainId: CHAIN_ID, token: TOKEN, guard: GUARD, payee: LAB, publicOrigin: ORIGIN, source: 'hardware' },
    });
    // Seed a fixture-source quote directly in hwStore and verify paid retry refuses it
    await (await import('node:fs/promises')).mkdir(join(hwStore, 'quotes'), { recursive: true });
    await writeFile(
      join(hwStore, 'quotes', 'p2-m3-hw-mismatch.json'),
      JSON.stringify({
        version: 1,
        jobId: 'p2-m3-hw-mismatch',
        jobIdHash: hashJobId('p2-m3-hw-mismatch'),
        source: 'fixture',
        image: 'buggy',
        expectedName: 'LabSensor',
        admittedSha256: FIXTURE_IMAGES.buggy.admittedSha256,
        buyer: BUYER,
        sessionId: '1',
        quoteId: `0x${'11'.repeat(32)}`,
        quoteHash: `0x${'22'.repeat(32)}`,
        expiresAt: '1796503120',
        payee: LAB,
        token: TOKEN,
        guard: GUARD,
        chainId: CHAIN_ID.toString(),
        envelope: {},
        createdAt: new Date().toISOString(),
      }),
    );
    const hwReject = await hwSvc.handlePostRuns(
      { jobId: 'p2-m3-hw-mismatch' },
      encodePaymentHeader({ reserveTx: ('0x' + 'dd'.repeat(32)) as Hex, runId: '99', sessionId: '1', quoteHash: `0x${'22'.repeat(32)}`, jobId: 'p2-m3-hw-mismatch' }),
    );
    assert.equal(hwReject.status, 409);
    assert.equal(await mock.readCount(), 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('GET /runs/%ZZ returns 400 without crashing and non-terminal BUSY dispatch stays unresolved + holds quote slot until refunded', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bench402-busy-'));
  try {
    const scriptPath = join(dir, 'busy-mock.mjs');
    await writeFile(
      scriptPath,
      `
      const args = process.argv.slice(2);
      if (args[0] === 'health') {
        process.stdout.write(JSON.stringify({ version: 1, source: 'fixture', command: 'health', status: 'READY', benchId: 'bench402-fixture-01' }) + '\\n');
        process.exit(0);
      }
      const jobId = args[args.indexOf('--job') + 1];
      process.stdout.write(JSON.stringify({
        version: 1,
        source: 'fixture',
        command: 'run',
        jobId,
        recipe: 'ble.adv',
        expectedName: 'LabSensor',
        outcome: 'BUSY',
        finding: { code: 'BENCH_BUSY', detail: 'Another run holds the bench' },
      }) + '\\n');
      process.exit(0);
      `,
      { mode: 0o755 },
    );

    const storeDir = join(dir, 'store');
    const runnerConfig = { ...createMockRunnerConfig(), executable: process.execPath, prefixArgs: [scriptPath] };
    const benchJobs = createBenchJobService({ storeDir, runnerConfig });
    const chain = makeChainMock({ chainTime: 1796503000n });
    const svc = createLabRunsService({
      storeDir,
      benchJobs,
      chain: chain.verifier,
      config: { chainId: CHAIN_ID, token: TOKEN, guard: GUARD, payee: LAB, publicOrigin: ORIGIN, source: 'fixture' },
    });
    const server = createLabHttpServer({ runsService: svc, hardwareDispatchAvailable: true, workerAuthToken: 'tok-secret' });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // Malformed percent encoding must return 400 cleanly and keep server alive
      const badUriResp = await fetch(`${baseUrl}/runs/%ZZ`);
      assert.equal(badUriResp.status, 400);
      const healthResp = await fetch(`${baseUrl}/health`);
      assert.equal(healthResp.status, 200);

      // Quote + reserve a run whose bench returns BUSY
      const q = await svc.handlePostRuns({ buyer: BUYER, sessionId: '1', image: 'buggy', expectedName: 'LabSensor', jobId: 'p2-m3-busy-01' });
      assert.equal(q.status, 402);
      const qExtra = (q.body as { accepts: Array<{ extra: { quoteHash: Hex } }> }).accepts[0].extra;
      chain.setLastQuote(qExtra.quoteHash, 'p2-m3-busy-01', `0x${FIXTURE_IMAGES.buggy.admittedSha256}` as Hex);

      const reserveTx = 'aa'.repeat(32);
      const paid = await svc.handlePostRuns(
        { jobId: 'p2-m3-busy-01' },
        encodePaymentHeader({ reserveTx, runId: '1', sessionId: '1', quoteHash: qExtra.quoteHash, jobId: 'p2-m3-busy-01' }),
      );
      assert.equal(paid.status, 202);
      await svc.waitForInFlight('p2-m3-busy-01');

      // Duplicate retry using 0x prefix must normalize identically
      const replay0x = await svc.handlePostRuns(
        { jobId: 'p2-m3-busy-01' },
        encodePaymentHeader({ reserveTx: `0x${reserveTx}`, runId: '1', sessionId: '1', quoteHash: qExtra.quoteHash, jobId: 'p2-m3-busy-01' }),
      );
      assert.equal(replay0x.status, 200);

      const getAfterBusy = await svc.handleGetRun('p2-m3-busy-01');
      assert.equal(getAfterBusy.status, 200);
      assert.equal((getAfterBusy.body as { status: string }).status, 'unresolved');

      const bundle = await svc.readBoundJobRecord('p2-m3-busy-01');
      assert.equal(bundle.dispatchFailure?.code, 'BENCH_BUSY');

      // Quote slot MUST remain held while BUSY reservation has no refund envelope yet
      const qBlocked = await svc.handlePostRuns({ buyer: BUYER2, sessionId: '2', image: 'buggy', expectedName: 'LabSensor', jobId: 'p2-m3-busy-02' });
      assert.equal(qBlocked.status, 409);

      // Once refund envelope is recorded, status moves to completed AND quote slot releases
      const envRes = await svc.recordSettlementEnvelope('p2-m3-busy-01', {
        version: 1,
        kind: 'refund',
        jobId: 'p2-m3-busy-01',
        runId: '1',
        code: 'BENCH_BUSY',
        txHash: 'bb'.repeat(32),
        state: 'committed',
      });
      assert.equal(envRes.status, 200);
      const getAfterRefund = await svc.handleGetRun('p2-m3-busy-01');
      assert.equal((getAfterRefund.body as { status: string }).status, 'completed');

      const qAfterRefund = await svc.handlePostRuns({ buyer: BUYER2, sessionId: '2', image: 'buggy', expectedName: 'LabSensor', jobId: 'p2-m3-busy-02' });
      assert.equal(qAfterRefund.status, 402);
    } finally {
      await new Promise<void>((r, e) => server.close(err => err ? e(err) : r()));
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('POST /builds auth, cold/cached ADMITTED, REJECTED/UNAVAILABLE handling, missing/changed file, restart, built POST /runs, and simulationOnly cap quote', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bench402-lab-builds-'));
  try {
    const pinnedBase = '8354774b399a10b85958f195bffe9b5774083665';
    const buildCountPath = join(dir, 'build-count.txt');
    const runCountPath = join(dir, 'run-count.txt');
    const buildModePath = join(dir, 'build-mode.txt');
    const builtBinPath = join(dir, 'built-app.bin');
    await writeFile(buildCountPath, '0');
    await writeFile(runCountPath, '0');
    await writeFile(buildModePath, 'admitted');
    const appBytes = Buffer.from('esp32s3-m4-built-app-binary');
    await writeFile(builtBinPath, appBytes);
    const { createHash } = await import('node:crypto');
    const appSha = createHash('sha256').update(appBytes).digest('hex');

    const mockScript = join(dir, 'mock-build-and-run.mjs');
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
        const n = Number(readFileSync(${JSON.stringify(buildCountPath)}, 'utf8')) + 1;
        writeFileSync(${JSON.stringify(buildCountPath)}, String(n));
        const mode = readFileSync(${JSON.stringify(buildModePath)}, 'utf8').trim();
        if (mode === 'unavailable') {
          console.log(JSON.stringify({ version: 1, command: 'build', base, diffSha256, status: 'UNAVAILABLE', reason: { code: 'BUILD_BUSY', detail: 'Another build is running at C:\\\\Users\\\\harsh\\\\proj and D:/esp/v5.5.2/esp-idf' } }));
          process.exit(0);
        }
        if (mode === 'compile_error') {
          console.log(JSON.stringify({ version: 1, command: 'build', base, diffSha256, status: 'REJECTED', reason: { code: 'COMPILE_ERROR', detail: '/Users/harsh/proj/ble_adv.c: error: undeclared' } }));
          process.exit(0);
        }
        writeFileSync(${JSON.stringify(builtBinPath)}, ${JSON.stringify(appBytes.toString('utf8'))});
        console.log(JSON.stringify({ version: 1, command: 'build', base, diffSha256, status: 'ADMITTED', imageSha256: ${JSON.stringify(appSha)}, imagePath: ${JSON.stringify(builtBinPath)} }));
        process.exit(0);
      }
      if (args[0] === 'run') {
        const n = Number(readFileSync(${JSON.stringify(runCountPath)}, 'utf8')) + 1;
        writeFileSync(${JSON.stringify(runCountPath)}, String(n));
        const jobId = args[args.indexOf('--job') + 1];
        const img = args[args.indexOf('--image') + 1];
        const flashedSha256 = createHash('sha256').update(readFileSync(img)).digest('hex');
        const passTpl = ${JSON.stringify((await import('../../schema/fixtures/bench-pass.json', { with: { type: 'json' } })).default)};
        console.log(JSON.stringify({ ...passTpl, jobId, flashedSha256 }));
        process.exit(0);
      }
      process.exit(2);
      `,
    );

    const storeDir = join(dir, 'store');
    const runnerConfig = { ...createMockRunnerConfig(), executable: process.execPath, prefixArgs: [mockScript] };
    const chainState = { chainTime: 1796503000n, sessionRunCount: 0, sessionAvailable: 60_000n };
    const chain = makeChainMock(chainState);
    let svc = createLabRunsService({
      storeDir,
      benchJobs: createBenchJobService({ storeDir, runnerConfig }),
      chain: chain.verifier,
      config: { chainId: CHAIN_ID, token: TOKEN, guard: GUARD, payee: LAB, publicOrigin: ORIGIN, source: 'fixture' },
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
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      // Auth required and distinct from worker token
      const noAuth = await fetch(`${baseUrl}/builds`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ base: pinnedBase, diff: '' }),
      });
      assert.equal(noAuth.status, 401);
      const wrongAuth = await fetch(`${baseUrl}/builds`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer worker-secret' },
        body: JSON.stringify({ base: pinnedBase, diff: '' }),
      });
      assert.equal(wrongAuth.status, 401);

      // Transient UNAVAILABLE returns 503 and is NOT cached; retry succeeds without flashing
      await writeFile(buildModePath, 'unavailable');
      const unavailRes = await fetch(`${baseUrl}/builds`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer build-secret' },
        body: JSON.stringify({ base: pinnedBase, diff: '' }),
      });
      assert.equal(unavailRes.status, 503);
      const unavailBody = (await unavailRes.json()) as { status: string; reason: { code: string; detail: string } };
      assert.equal(unavailBody.status, 'UNAVAILABLE');
      assert.equal(unavailBody.reason.code, 'BUILD_BUSY');
      assert.ok(!unavailBody.reason.detail.includes('C:\\Users\\harsh'), 'host path must be redacted');
      assert.ok(!unavailBody.reason.detail.includes('D:/esp'), 'forward-slash Windows drive path must be redacted');

      // Retry after transient UNAVAILABLE -> cold ADMITTED
      await writeFile(buildModePath, 'admitted');
      const repairDiff = [
        'diff --git a/firmware/example/main/ble_adv.c b/firmware/example/main/ble_adv.c',
        'index 8571670..85ddd0a 100644',
        '--- a/firmware/example/main/ble_adv.c',
        '+++ b/firmware/example/main/ble_adv.c',
        '@@ -16,1 +16,2 @@ static void advertise(void)',
        '     fields.flags = BLE_HS_ADV_F_DISC_GEN | BLE_HS_ADV_F_BREDR_UNSUP;',
        '+    fields.name_is_complete = 1;',
        '',
      ].join('\n');
      const coldRes = await fetch(`${baseUrl}/builds`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer build-secret' },
        body: JSON.stringify({ base: pinnedBase, diff: repairDiff }),
      });
      assert.equal(coldRes.status, 200);
      const coldBody = (await coldRes.json()) as Record<string, unknown>;
      assert.equal(coldBody.status, 'ADMITTED');
      assert.equal(coldBody.imageSha256, appSha);
      assert.equal('imagePath' in coldBody, false);
      assert.equal(await readFile(buildCountPath, 'utf8'), '2');
      assert.equal(await readFile(runCountPath, 'utf8'), '0');

      // Cached ADMITTED does not rebuild
      const cachedRes = await fetch(`${baseUrl}/builds`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer build-secret' },
        body: JSON.stringify({ base: pinnedBase, diff: repairDiff }),
      });
      assert.equal(cachedRes.status, 200);
      assert.equal(await readFile(buildCountPath, 'utf8'), '2');

      // Policy rejection (wrong file, CRLF, wrong base) -> free 422 without spawning build
      const badFileRes = await fetch(`${baseUrl}/builds`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer build-secret' },
        body: JSON.stringify({
          base: pinnedBase,
          diff: 'diff --git a/firmware/example/CMakeLists.txt b/firmware/example/CMakeLists.txt\n--- a/firmware/example/CMakeLists.txt\n+++ b/firmware/example/CMakeLists.txt\n@@ -1 +1,2 @@\n+# bad\n',
        }),
      });
      assert.equal(badFileRes.status, 422);
      assert.equal(await readFile(buildCountPath, 'utf8'), '2');

      // Compile error rejection from runner is cached (no rebuild on retry)
      await writeFile(buildModePath, 'compile_error');
      const compErrDiff = repairDiff.replace('fields.name_is_complete = 1;', 'fields.name_is_complete = broken;');
      const compRes1 = await fetch(`${baseUrl}/builds`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer build-secret' },
        body: JSON.stringify({ base: pinnedBase, diff: compErrDiff }),
      });
      assert.equal(compRes1.status, 422);
      const compBody1 = (await compRes1.json()) as { status: string; reason: { code: string; detail: string } };
      assert.equal(compBody1.reason.code, 'COMPILE_ERROR');
      assert.ok(!compBody1.reason.detail.includes('/Users/harsh'), 'host path must be redacted');
      assert.equal(await readFile(buildCountPath, 'utf8'), '3');

      const compRes2 = await fetch(`${baseUrl}/builds`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer build-secret' },
        body: JSON.stringify({ base: pinnedBase, diff: compErrDiff }),
      });
      assert.equal(compRes2.status, 422);
      assert.equal(await readFile(buildCountPath, 'utf8'), '3');

      // Changed / missing file on disk blocks quote and forces rebuild on next /builds
      await writeFile(builtBinPath, 'tampered');
      const buildId = String(coldBody.buildId);
      const qTampered = await svc.handlePostRuns({
        buyer: BUYER,
        sessionId: '1',
        image: 'built',
        buildId,
        expectedName: 'LabSensor',
        jobId: 'p2-m4-tampered-01',
      });
      assert.equal(qTampered.status, 409);

      // Re-precheck rebuilds when artifact changed on disk
      await writeFile(buildModePath, 'admitted');
      const rebuiltRes = await fetch(`${baseUrl}/builds`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer build-secret' },
        body: JSON.stringify({ base: pinnedBase, diff: repairDiff }),
      });
      assert.equal(rebuiltRes.status, 200);
      assert.equal(await readFile(buildCountPath, 'utf8'), '4');

      // Reject opaque image inputs on POST /runs
      const qOpaque = await svc.handlePostRuns({
        buyer: BUYER,
        sessionId: '1',
        image: 'built',
        buildId,
        imagePath: '/etc/passwd',
        expectedName: 'LabSensor',
      });
      assert.equal(qOpaque.status, 400);

      // Quote, reserve, paid retry, and restart persistence for built image
      const qBuilt = await svc.handlePostRuns({
        buyer: BUYER,
        sessionId: '1',
        image: 'built',
        buildId,
        expectedName: 'LabSensor',
        jobId: 'p2-m4-built-run-01',
      });
      assert.equal(qBuilt.status, 402);
      const vBuilt = verify402EnvelopeAgainstQuote(qBuilt.body, {
        expectedResource: `${ORIGIN}/runs`,
        expectedPayee: LAB,
        expectedToken: TOKEN,
        expectedGuard: GUARD,
        expectedChainId: CHAIN_ID,
        expectedBuyer: BUYER,
        expectedSessionId: 1n,
        expectedJobId: 'p2-m4-built-run-01',
        expectedFirmwareSha256: appSha,
        expectedName: 'LabSensor',
        currentChainTime: chainState.chainTime,
      });
      chain.setLastQuote(vBuilt.quoteHash, 'p2-m4-built-run-01', `0x${appSha}` as Hex);

      // Restart service before paid retry
      svc = createLabRunsService({
        storeDir,
        benchJobs: createBenchJobService({ storeDir, runnerConfig }),
        chain: chain.verifier,
        config: { chainId: CHAIN_ID, token: TOKEN, guard: GUARD, payee: LAB, publicOrigin: ORIGIN, source: 'fixture' },
      });

      const paidBuilt = await svc.handlePostRuns(
        { jobId: 'p2-m4-built-run-01' },
        encodePaymentHeader({
          reserveTx: `0x${'aa'.repeat(32)}`,
          runId: '1',
          sessionId: '1',
          quoteHash: vBuilt.quoteHash,
          jobId: 'p2-m4-built-run-01',
        }),
      );
      assert.equal(paidBuilt.status === 200 || paidBuilt.status === 202, true);
      await svc.waitForInFlight('p2-m4-built-run-01');
      assert.equal(await readFile(runCountPath, 'utf8'), '1');

      const bundle = await svc.readBoundJobRecord('p2-m4-built-run-01');
      assert.equal(bundle.quote?.image, 'built');
      assert.equal(bundle.quote?.build?.buildId, buildId);
      assert.equal(bundle.buildRecord?.status, 'ADMITTED');
      assert.equal('imagePath' in (bundle.buildRecord ?? {}), false);

      // Simulation-only 3rd-attempt quote on session at cap (runCount: 2, available: 20000)
      chainState.sessionRunCount = 2;
      chainState.sessionAvailable = 20_000n;
      const normalExhausted = await svc.handlePostRuns({
        buyer: BUYER,
        sessionId: '1',
        image: 'built',
        buildId,
        expectedName: 'LabSensor',
        jobId: 'p2-m4-normal-cap-01',
      });
      assert.equal(normalExhausted.status, 409);

      const simQuote = await svc.handlePostRuns({
        buyer: BUYER,
        sessionId: '1',
        image: 'built',
        buildId,
        expectedName: 'LabSensor',
        jobId: 'p2-m4-sim-cap-01',
        simulationOnly: true,
      });
      assert.equal(simQuote.status, 402);
      const simVerified = verify402EnvelopeAgainstQuote(simQuote.body, {
        expectedResource: `${ORIGIN}/runs`,
        expectedPayee: LAB,
        expectedToken: TOKEN,
        expectedGuard: GUARD,
        expectedChainId: CHAIN_ID,
        expectedBuyer: BUYER,
        expectedSessionId: 1n,
        expectedJobId: 'p2-m4-sim-cap-01',
        expectedFirmwareSha256: appSha,
        expectedName: 'LabSensor',
        currentChainTime: chainState.chainTime,
      });

      // Simulation quote did NOT persist a quotable job or hold the slot!
      const simPaidRefused = await svc.handlePostRuns(
        { jobId: 'p2-m4-sim-cap-01' },
        encodePaymentHeader({
          reserveTx: `0x${'bb'.repeat(32)}`,
          runId: '2',
          sessionId: '1',
          quoteHash: simVerified.quoteHash,
          jobId: 'p2-m4-sim-cap-01',
        }),
      );
      assert.equal(simPaidRefused.status, 404);
      assert.equal(await readFile(runCountPath, 'utf8'), '1');
    } finally {
      await new Promise<void>((r, e) => server.close(err => err ? e(err) : r()));
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
