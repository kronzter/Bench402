import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Address, Hex } from 'viem';
import type { BuyerChainAdapter } from '../src/buyer.ts';
import type { EnsReader } from '../src/discovery.ts';
import { createLabHttpServer } from '../src/lab-service.ts';
import { createJudgeHttpServer, createJudgeService } from '../src/judge-service.ts';

const TOKEN = '0x1a5bb9e9a5bbafc2798252174244488252ec132e' as Address;
const GUARD = '0xef65be3595288ea84e261c83da91c860bc411094' as Address;
const LAB = '0x588311914d94e9dbef6e4d63961899ac8804dd37' as Address;
const BUYER = '0x791dac27b928c6e5d44aed88e1e47521a16f1eb4' as Address;

function makeEnsReader(endpoint: string): EnsReader {
  return {
    async getChainId() {
      return 11155111;
    },
    async hasReceivingAddress() {
      return true;
    },
    async getEnsText({ key }) {
      if (key === 'agent-endpoint[http]') return endpoint;
      if (key === 'agent-context') {
        return JSON.stringify({
          service: 'bench402',
          benchId: 'bench402-01',
          recipe: 'ble.adv',
          chainId: 0x54434849,
          token: TOKEN,
          guard: GUARD,
        });
      }
      return null;
    },
    async getEnsAddress() {
      return LAB;
    },
  };
}

function makeFakeChain(state: {
  balance: bigint;
  allowance?: bigint;
  nextSessionId?: bigint;
  sessions?: Map<
    string,
    { buyer: Address; available: bigint; expiresAt: bigint; runCount: number; liveReservations: number; closed: boolean }
  >;
  runs?: Map<string, { sessionId: bigint; leaseDeadline: bigint; status: number }>;
  openCalls?: string[];
  closeCalls?: string[];
  timeoutCalls?: string[];
}): BuyerChainAdapter {
  const sessions = state.sessions ?? new Map();
  const runs = state.runs ?? new Map();
  let allowance = state.allowance ?? 0n;
  let nextSession = state.nextSessionId ?? 10n;
  let chainTime = 1800000000n;

  return {
    chainId: 0x54434849n,
    buyerAddress: BUYER,
    async getChainTime() {
      return chainTime;
    },
    async getTokenDecimals() {
      return 6;
    },
    async getTokenBalance() {
      return state.balance;
    },
    async getTokenAllowance() {
      return allowance;
    },
    async getGuardConfig() {
      return { token: TOKEN, lab: LAB, leaseDuration: 240n };
    },
    async getSession(_guard, sessionId) {
      return (
        sessions.get(sessionId.toString()) ?? {
          buyer: BUYER,
          available: 0n,
          expiresAt: 0n,
          runCount: 0,
          liveReservations: 0,
          closed: true,
        }
      );
    },
    async getRun(_guard, runId) {
      return (
        runs.get(runId.toString()) ?? {
          sessionId: 0n,
          leaseDeadline: 0n,
          status: 0,
        }
      );
    },
    async approveToken(_token, _spender, amount) {
      allowance = amount;
      return { hash: '0x' + 'aa'.repeat(32) };
    },
    async openSession(_guard, expiresAt, opId) {
      state.openCalls?.push(opId);
      const sessionId = nextSession++;
      state.balance -= 60000n;
      allowance = 0n;
      sessions.set(sessionId.toString(), {
        buyer: BUYER,
        available: 60000n,
        expiresAt,
        runCount: 0,
        liveReservations: 0,
        closed: false,
      });
      return {
        hash: '0x' + 'bb'.repeat(32),
        sessionId,
        budget: 60000n,
        expiresAt,
      };
    },
    async reserve() {
      throw Error('reserve not used directly in fake chain test');
    },
    async claimTimeout(_guard, runId, opId) {
      state.timeoutCalls?.push(opId);
      const r = runs.get(runId.toString());
      if (r) r.status = 4;
      return { hash: '0x' + 'cc'.repeat(32) };
    },
    async closeSession(_guard, sessionId, opId) {
      state.closeCalls?.push(opId);
      const s = sessions.get(sessionId.toString());
      const returnedAmount = s ? s.available : 0n;
      if (s) {
        s.available = 0n;
        s.closed = true;
      }
      return { hash: '0x' + 'dd'.repeat(32), returnedAmount };
    },
    async simulateReserve() {
      return {
        to: GUARD,
        from: BUYER,
        calldata: '0x1234' as Hex,
        height: 2100500,
        blockTime: chainTime,
        status: 0,
        returnData: '0xcd270357' as Hex,
        decodedError: 'RunCapExceeded',
      };
    },
  };
}

test('lab GET /health preserves ENS fields and incorporates fresh runner health (Available, Busy, Offline, Unknown)', async () => {
  let runnerState: 'READY' | 'BUSY' | 'UNAVAILABLE' | 'THROW' = 'READY';
  const server = createLabHttpServer({
    hardwareDispatchAvailable: true,
    checkRunnerHealth: async () => {
      if (runnerState === 'THROW') throw Error('serial probe failed');
      return { status: runnerState, checkedAt: '2026-12-06T07:00:00.000Z' };
    },
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  try {
    const readHealth = async () => (await fetch(`http://127.0.0.1:${port}/health`)).json() as Promise<Record<string, unknown>>;

    let h = await readHealth();
    assert.equal(h.service, 'bench402');
    assert.equal(h.benchId, 'bench402-01');
    assert.equal(h.recipe, 'ble.adv');
    assert.equal(h.hardwareDispatchAvailable, true);
    assert.equal(h.availability, 'Available');
    assert.equal(h.lastCheckedAt, '2026-12-06T07:00:00.000Z');

    runnerState = 'BUSY';
    h = await readHealth();
    assert.equal(h.availability, 'Busy');

    runnerState = 'UNAVAILABLE';
    h = await readHealth();
    assert.equal(h.availability, 'Offline');

    runnerState = 'THROW';
    h = await readHealth();
    assert.equal(h.availability, 'Unknown');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('judge-service reports Live sessions unavailable when healthy bench lacks sponsorship or has unresolved signer ops', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'judge-svc-avail-'));
  const opsDir = join(dir, 'ops');
  try {
    const labHealthServer = createLabHttpServer({
      hardwareDispatchAvailable: true,
      checkRunnerHealth: async () => ({ status: 'READY', checkedAt: '2026-12-06T07:00:00.000Z' }),
    });
    await new Promise<void>((resolve) => labHealthServer.listen(0, '127.0.0.1', resolve));
    const port = (labHealthServer.address() as { port: number }).port;
    const healthUrl = `https://127.0.0.1:${port}/health`;

    const chain = makeFakeChain({ balance: 40000n });
    const svc = createJudgeService({
      storeDir: join(dir, 'judge'),
      operationsDir: opsDir,
      labName: 'bench402.eth',
      ensReader: makeEnsReader(healthUrl),
      chain,
      maxSponsoredSessions: 2,
      fetcher: (async () =>
        new Response(
          JSON.stringify({
            service: 'bench402',
            benchId: 'bench402-01',
            recipe: 'ble.adv',
            hardwareDispatchAvailable: true,
            availability: 'Available',
            lastCheckedAt: '2026-12-06T07:00:00.000Z',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )) as typeof fetch,
    });

    const lowFunds = await svc.getAvailability();
    assert.equal(lowFunds.status, 'Available');
    assert.equal(lowFunds.liveSessionsAvailable, false);
    assert.match(lowFunds.reason ?? '', /Live sessions unavailable/i);

    await assert.rejects(() => svc.createVisitorSession(), /Live sessions unavailable/i);

    // Fund buyer, then simulate an unresolved signer journal blocking allocation
    chain.getTokenBalance = async () => 120000n;
    const funded = await svc.getAvailability();
    assert.equal(funded.liveSessionsAvailable, true);

    const { mkdir } = await import('node:fs/promises');
    await mkdir(opsDir, { recursive: true });
    await writeFile(
      join(opsDir, 'pending-op.intent.json'),
      JSON.stringify({ operationId: 'pending-op', mode: 'guard-tx', pubKey: 'buyer-key' }),
    );
    await writeFile(
      join(opsDir, 'pending-op.signed.json'),
      JSON.stringify({
        operationId: 'pending-op',
        mode: 'guard-tx',
        pubKey: 'buyer-key',
        sender: BUYER,
        hash: '0x' + '11'.repeat(32),
      }),
    );

    const blockedByOp = await svc.getAvailability();
    assert.equal(blockedByOp.liveSessionsAvailable, false);
    assert.match(blockedByOp.reason ?? '', /unresolved/i);

    await new Promise<void>((resolve) => labHealthServer.close(() => resolve()));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('judge-service creates opaque sessions, deduplicates workflow start, survives restart, preserves paid journals on Start over, and exposes HTTP endpoints', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'judge-svc-flow-'));
  try {
    const openCalls: string[] = [];
    const closeCalls: string[] = [];
    const timeoutCalls: string[] = [];
    const runs = new Map<string, { sessionId: bigint; leaseDeadline: bigint; status: number }>([
      ['77', { sessionId: 10n, leaseDeadline: 1799999900n, status: 1 }],
    ]);
    const chain = makeFakeChain({
      balance: 180000n,
      openCalls,
      closeCalls,
      timeoutCalls,
      runs,
    });
    const fetcher: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          service: 'bench402',
          benchId: 'bench402-01',
          recipe: 'ble.adv',
          hardwareDispatchAvailable: true,
          availability: 'Available',
          lastCheckedAt: '2026-12-06T07:05:00.000Z',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );

    let workflowExecs = 0;
    const svc = createJudgeService({
      storeDir: join(dir, 'judge'),
      operationsDir: join(dir, 'ops'),
      labName: 'bench402.eth',
      ensReader: makeEnsReader('https://bench402.kronzter.dev/health'),
      chain,
      fetcher,
      maxSponsoredSessions: 2,
      runWorkflow: async ({ session, persistUpdate }) => {
        workflowExecs += 1;
        await persistUpdate({
          measurements: [
            {
              jobId: 'p2-m5-judge-01',
              runId: '77',
              outcome: 'FAIL',
              findingCode: 'ADV_NAME_MISSING',
              findingDetail: 'Missing local name',
              paymentState: 'settled',
            },
          ],
          runCount: 1,
          spentAtomic: '20000',
          remainingAtomic: '40000',
        });
        assert.equal(session.signetSessionId, '10');
      },
    });

    const httpServer = createJudgeHttpServer({ judgeService: svc });
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const port = (httpServer.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      const availRes = await fetch(`${base}/api/availability`);
      assert.equal(availRes.status, 200);
      const availBody = (await availRes.json()) as { status: string; liveSessionsAvailable: boolean };
      assert.equal(availBody.status, 'Available');
      assert.equal(availBody.liveSessionsAvailable, true);

      const createRes = await fetch(`${base}/api/sessions`, { method: 'POST' });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()) as { visitorSessionId: string; signetSessionId: string; remainingAtomic: string };
      assert.match(created.visitorSessionId, /^[0-9a-f]{32}$/);
      assert.equal(created.signetSessionId, '10');
      assert.equal(created.remainingAtomic, '60000');
      assert.equal(openCalls.length, 1);

      // Duplicate workflow starts execute once
      const [s1, s2] = await Promise.all([
        fetch(`${base}/api/sessions/${created.visitorSessionId}/start`, { method: 'POST' }),
        fetch(`${base}/api/sessions/${created.visitorSessionId}/start`, { method: 'POST' }),
      ]);
      assert.equal(s1.status, 200);
      assert.equal(s2.status, 200);
      assert.equal(workflowExecs, 1);

      // Start over resets exploration cursor without replenishing mandate or erasing paid measurements
      const resetRes = await fetch(`${base}/api/sessions/${created.visitorSessionId}/reset`, { method: 'POST' });
      assert.equal(resetRes.status, 200);
      const afterReset = (await resetRes.json()) as { remainingAtomic: string; runCount: number; measurements: unknown[] };
      assert.equal(afterReset.remainingAtomic, '40000');
      assert.equal(afterReset.runCount, 1);
      assert.equal(afterReset.measurements.length, 1);

      // Simulate restart: new service instance resumes same session from disk
      const svcRestarted = createJudgeService({
        storeDir: join(dir, 'judge'),
        operationsDir: join(dir, 'ops'),
        labName: 'bench402.eth',
        ensReader: makeEnsReader('https://bench402.kronzter.dev/health'),
        chain,
        fetcher,
        maxSponsoredSessions: 2,
      });
      const resumed = await svcRestarted.getVisitorSession(created.visitorSessionId);
      assert.equal(resumed.signetSessionId, '10');
      assert.equal(resumed.remainingAtomic, '40000');

      // Timeout claim and close session work through shared buyer operations
      const timeoutRes = await fetch(`${base}/api/sessions/${created.visitorSessionId}/claim-timeout`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ runId: '77' }),
      });
      assert.equal(timeoutRes.status, 200);
      assert.equal(timeoutCalls.length, 1);

      const closeRes = await fetch(`${base}/api/sessions/${created.visitorSessionId}/close`, { method: 'POST' });
      assert.equal(closeRes.status, 200);
      assert.equal(closeCalls.length, 1);
    } finally {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
