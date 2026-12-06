import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Address, Hex } from 'viem';
import type { Quote } from '../src/quotes.ts';
import { hashQuote } from '../src/quotes.ts';
import { FIXTURE_IMAGES } from '../src/bench-record.ts';
import { build402Envelope, buildBleAdvQuote } from '../src/runs-protocol.ts';
import {
  buyerClaimTimeout,
  buyerCloseSession,
  buyerStatus,
  buyHardwareRun,
  precheckFirmware,
  simulateThirdAttemptCap,
  type BuyerChainAdapter,
} from '../src/buyer.ts';
import { health } from '../src/status.ts';

const CHAIN_ID = 1413695561n;
const TOKEN = '0x1a5bb9e9a5bbafc2798252174244488252ec132e' as Address;
const GUARD = '0xef65be3595288ea84e261c83da91c860bc411094' as Address;
const LAB = '0x588311914d94e9dbef6e4d63961899ac8804dd37' as Address;
const BUYER = '0x791dac27b928c6e5d44aed88e1e47521a16f1eb4' as Address;
const WRONG = '0x9999999999999999999999999999999999999999' as Address;

function makeEnsReader(overrides?: { payee?: Address; token?: Address; guard?: Address; endpoint?: string }) {
  const profile = {
    service: 'bench402',
    benchId: 'bench402-01',
    recipe: 'ble.adv',
    chainId: 1413695561,
    token: overrides?.token ?? TOKEN,
    guard: overrides?.guard ?? GUARD,
  };
  return {
    getChainId: async () => 11155111,
    hasReceivingAddress: async () => true,
    getEnsText: async ({ key }: { key: string }) =>
      key === 'agent-context' ? JSON.stringify(profile) : (overrides?.endpoint ?? 'https://bench402.kronzter.dev/health'),
    getEnsAddress: async () => overrides?.payee ?? LAB,
  };
}

function makeFakeChain(opts?: { guardLab?: Address; guardToken?: Address; decimals?: number }) {
  const calls: string[] = [];
  let allowance = 0n;
  let sessionCount = 0n;
  let runCount = 0n;
  const adapter: BuyerChainAdapter = {
    chainId: CHAIN_ID,
    buyerAddress: BUYER,
    getChainTime: async () => 1796503000n,
    getTokenDecimals: async () => opts?.decimals ?? 6,
    getTokenBalance: async () => 60_000n,
    getTokenAllowance: async () => allowance,
    getGuardConfig: async () => ({
      token: opts?.guardToken ?? TOKEN,
      lab: opts?.guardLab ?? LAB,
      leaseDuration: 240n,
    }),
    getSession: async () => ({
      buyer: BUYER,
      available: 60_000n,
      expiresAt: 1796506600n,
      runCount: 0,
      liveReservations: 0,
      closed: false,
    }),
    getRun: async () => ({ sessionId: 1n, leaseDeadline: 1796503240n, status: 1 }),
    approveToken: async (_token, _spender, amount, opId) => {
      calls.push(`approve:${amount.toString()}:${opId}`);
      allowance = amount;
      return { hash: '0x' + '11'.repeat(32) };
    },
    openSession: async (_guard, _expiresAt, opId) => {
      calls.push(`openSession:${opId}`);
      sessionCount += 1n;
      return { hash: '0x' + '22'.repeat(32), sessionId: sessionCount, budget: 60_000n, expiresAt: 1796506600n };
    },
    reserve: async (guard, quote: Quote, opId) => {
      calls.push(`reserve:${opId}`);
      runCount += 1n;
      return {
        hash: '0x' + '33'.repeat(32),
        runId: runCount,
        sessionId: quote.sessionId,
        leaseDeadline: 1796503240n,
        quoteHash: hashQuote(CHAIN_ID, guard, quote),
      };
    },
    claimTimeout: async () => ({ hash: '0x' + '44'.repeat(32) }),
    closeSession: async () => ({ hash: '0x' + '55'.repeat(32), returnedAmount: 60_000n }),
    simulateReserve: async (guard, _quote) => ({
      to: guard,
      from: BUYER,
      calldata: '0x1234' as Hex,
      height: 2100400,
      blockTime: 1796532000n,
      status: 0 as const,
      returnData: '0xcd270357' as Hex,
      decodedError: 'RunCapExceeded',
    }),
  };
  return { adapter, calls };
}

test('buyer refuses mismatched payee/guard config before token approval and refuses tampered 402 quote before reserve', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bench402-buyer-'));
  try {
    const { adapter: badGuardLab, calls: calls1 } = makeFakeChain({ guardLab: WRONG });
    await assert.rejects(
      buyHardwareRun({
        name: 'bench402.eth',
        ensReader: makeEnsReader(),
        chain: badGuardLab,
        purchaseDir: join(dir, 'p1'),
        image: 'buggy',
        admittedSha256: FIXTURE_IMAGES.buggy.admittedSha256,
        fetcher: async () => Response.json(health),
      }),
      /guard lab/i,
    );
    assert.equal(calls1.length, 0);

    // Mismatched payee inside 402 quote must stop BEFORE reserve
    const { adapter, calls } = makeFakeChain();
    const sha = FIXTURE_IMAGES.buggy.admittedSha256;
    const tamperedFetcher = async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/health')) return Response.json({ ...health, hardwareDispatchAvailable: true });
      if (url.endsWith('/runs') && init?.method === 'POST') {
        const built = buildBleAdvQuote({
          chainId: CHAIN_ID,
          guard: GUARD,
          quoteId: `0x${'ab'.repeat(32)}`,
          sessionId: 1n,
          buyer: BUYER,
          jobId: 'p2-m3-badquote',
          firmwareSha256: sha,
          expiresAt: 1796503120n,
          payee: WRONG,
        });
        const env = build402Envelope({
          source: 'fixture',
          resource: 'https://bench402.kronzter.dev/runs',
          token: TOKEN,
          guard: GUARD,
          chainId: CHAIN_ID,
          jobId: 'p2-m3-badquote',
          firmwareSha256: sha,
          quote: built.quote,
          quoteHash: built.quoteHash,
        });
        return new Response(JSON.stringify(env), { status: 402, headers: { 'content-type': 'application/json' } });
      }
      throw Error(`Unexpected fetch ${url}`);
    };

    await assert.rejects(
      buyHardwareRun({
        name: 'bench402.eth',
        ensReader: makeEnsReader(),
        chain: adapter,
        purchaseDir: join(dir, 'p2'),
        image: 'buggy',
        jobId: 'p2-m3-badquote',
        admittedSha256: sha,
        fetcher: tamperedFetcher as typeof fetch,
      }),
      /payee/i,
    );
    assert.equal(calls.some(c => c.startsWith('reserve:')), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('buyer opens 60k session, reserves once, persists purchase intent, and reuses original ID/reserveTx on retry', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bench402-buyer-ok-'));
  try {
    const { adapter, calls } = makeFakeChain();
    const sha = FIXTURE_IMAGES.buggy.admittedSha256;
    const paidHeaders: string[] = [];
    let pollCount = 0;

    const fetcher = async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/health')) return Response.json({ ...health, hardwareDispatchAvailable: true });
      if (url.endsWith('/runs') && init?.method === 'POST') {
        const headers = new Headers(init.headers);
        const xPay = headers.get('x-payment');
        if (!xPay) {
          const body = JSON.parse(String(init.body)) as { jobId: string; sessionId: string };
          const built = buildBleAdvQuote({
            chainId: CHAIN_ID,
            guard: GUARD,
            quoteId: `0x${'cd'.repeat(32)}`,
            sessionId: BigInt(body.sessionId),
            buyer: BUYER,
            jobId: body.jobId,
            firmwareSha256: sha,
            expiresAt: 1796503120n,
            payee: LAB,
          });
          const env = build402Envelope({
            source: 'fixture',
            resource: 'https://bench402.kronzter.dev/runs',
            token: TOKEN,
            guard: GUARD,
            chainId: CHAIN_ID,
            jobId: body.jobId,
            firmwareSha256: sha,
            quote: built.quote,
            quoteHash: built.quoteHash,
          });
          return new Response(JSON.stringify(env), { status: 402, headers: { 'content-type': 'application/json' } });
        }
        paidHeaders.push(xPay);
        return new Response(JSON.stringify({ jobId: 'p2-m3-buy-01', status: 'running', reservation: { runId: '1' } }), {
          status: 202,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/runs/p2-m3-buy-01') && (!init?.method || init.method === 'GET')) {
        pollCount++;
        return Response.json({ jobId: 'p2-m3-buy-01', status: 'completed', outcome: 'FAIL' });
      }
      throw Error(`Unexpected fetch ${url}`);
    };

    const purchaseDir = join(dir, 'purchases');
    const first = await buyHardwareRun({
      name: 'bench402.eth',
      ensReader: makeEnsReader(),
      chain: adapter,
      purchaseDir,
      image: 'buggy',
      jobId: 'p2-m3-buy-01',
      admittedSha256: sha,
      fetcher: fetcher as typeof fetch,
      pollIntervalMs: 1,
    });
    assert.equal(first.jobId, 'p2-m3-buy-01');
    assert.equal(first.runId, '1');
    assert.equal(first.sessionId, '1');
    assert.equal(calls.filter(c => c.startsWith('approve:60000:')).length, 1);
    assert.equal(calls.filter(c => c.startsWith('openSession:')).length, 1);
    assert.equal(calls.filter(c => c.startsWith('reserve:')).length, 1);
    assert.equal(pollCount, 1);

    // Retry with same jobId reuses original purchase and reserveTx without a second reserve!
    const retry = await buyHardwareRun({
      name: 'bench402.eth',
      ensReader: makeEnsReader(),
      chain: adapter,
      purchaseDir,
      image: 'buggy',
      jobId: 'p2-m3-buy-01',
      admittedSha256: sha,
      sessionId: 1n,
      fetcher: fetcher as typeof fetch,
      pollIntervalMs: 1,
    });
    assert.equal(retry.reserveTx, first.reserveTx);
    assert.equal(calls.filter(c => c.startsWith('reserve:')).length, 1);
    assert.equal(paidHeaders.length, 2);
    assert.equal(paidHeaders[0], paidHeaders[1]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('buyerStatus, buyerClaimTimeout (deadline - 1 vs exact deadline), and buyerCloseSession (live reservation check)', async () => {
  const { adapter } = makeFakeChain();
  let chainTime = 1796503239n; // deadline - 1
  let runStatus = 1;
  let liveRes = 1;
  let closed = false;
  adapter.getChainTime = async () => chainTime;
  adapter.getRun = async () => ({ sessionId: 1n, leaseDeadline: 1796503240n, status: runStatus });
  adapter.getSession = async () => ({
    buyer: BUYER,
    available: 40_000n,
    expiresAt: 1796506600n,
    runCount: 1,
    liveReservations: liveRes,
    closed,
  });
  adapter.claimTimeout = async () => {
    runStatus = 4;
    liveRes = 0;
    return { hash: `0x${'44'.repeat(32)}` };
  };
  adapter.closeSession = async () => {
    closed = true;
    return { hash: `0x${'55'.repeat(32)}`, returnedAmount: 40_000n };
  };

  const ensReader = makeEnsReader();
  const fetcher = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith('/health')) return Response.json(health);
    return Response.json({ jobId: 'p2-m3-buy-01', status: 'running' });
  }) as typeof fetch;

  const st = await buyerStatus({ name: 'bench402.eth', ensReader, chain: adapter, jobId: 'p2-m3-buy-01', sessionId: 1n, runId: 1n, fetcher });
  assert.equal(st.run?.status, 1);
  assert.equal(st.session?.liveReservations, 1);

  // Live reservation refuses closeSession
  await assert.rejects(buyerCloseSession({ name: 'bench402.eth', ensReader, chain: adapter, sessionId: 1n, fetcher }), /live reservation/i);

  // Deadline - 1 refuses claimTimeout
  await assert.rejects(buyerClaimTimeout({ name: 'bench402.eth', ensReader, chain: adapter, runId: 1n, fetcher }), /Lease not expired/);

  // Exact deadline succeeds and fresh reader confirms status 4
  chainTime = 1796503240n;
  const timedOut = await buyerClaimTimeout({ name: 'bench402.eth', ensReader, chain: adapter, runId: 1n, fetcher });
  assert.equal(timedOut.finalStatus, 4);

  // Now closeSession succeeds and returns 40,000
  const closedRes = await buyerCloseSession({ name: 'bench402.eth', ensReader, chain: adapter, sessionId: 1n, fetcher });
  assert.equal(closedRes.returnedAmount, '40000');
});

test('buyer refuses disabled hardwareDispatchAvailable before opening session and completes retry after reconciled 2nd reserve', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bench402-buyer-rec-'));
  try {
    const sha = FIXTURE_IMAGES.buggy.admittedSha256;
    const { adapter, calls } = makeFakeChain();
    const disabledFetcher = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/health')) return Response.json({ ...health, hardwareDispatchAvailable: false });
      throw Error(`Unexpected fetch ${url}`);
    }) as typeof fetch;

    await assert.rejects(
      buyHardwareRun({
        name: 'bench402.eth',
        ensReader: makeEnsReader(),
        chain: adapter,
        purchaseDir: join(dir, 'p-disabled'),
        image: 'buggy',
        jobId: 'p2-m3-disabled-01',
        admittedSha256: sha,
        fetcher: disabledFetcher,
      }),
      /hardwareDispatchAvailable=false/i,
    );
    assert.equal(calls.length, 0);

    // Crash after quote + 2nd reserve committed on-chain (runCount is already 2, <job>.reserved.json not written yet)
    let sessionRunCount = 1;
    let firstReserveFailAfterCommit = true;
    const recAdapter: BuyerChainAdapter = {
      ...adapter,
      getSession: async () => ({
        buyer: BUYER,
        available: sessionRunCount === 1 ? 40_000n : 20_000n,
        expiresAt: 1796506600n,
        runCount: sessionRunCount,
        liveReservations: sessionRunCount === 1 ? 0 : 1,
        closed: false,
      }),
      reserve: async (guard, quote, opId) => {
        sessionRunCount = 2;
        if (firstReserveFailAfterCommit) {
          firstReserveFailAfterCommit = false;
          throw Error('Pending: reconcile original hash; do not create another transaction');
        }
        return {
          hash: '0x' + '99'.repeat(32),
          runId: 2n,
          sessionId: quote.sessionId,
          leaseDeadline: 1796503240n,
          quoteHash: hashQuote(CHAIN_ID, guard, quote),
        };
      },
    };
    const recFetcher = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/health')) return Response.json({ ...health, hardwareDispatchAvailable: true });
      if (url.endsWith('/runs') && init?.method === 'POST') {
        const headers = new Headers(init.headers);
        if (!headers.get('x-payment')) {
          const body = JSON.parse(String(init.body)) as { jobId: string; sessionId: string };
          const built = buildBleAdvQuote({
            chainId: CHAIN_ID,
            guard: GUARD,
            quoteId: `0x${'ef'.repeat(32)}`,
            sessionId: BigInt(body.sessionId),
            buyer: BUYER,
            jobId: body.jobId,
            firmwareSha256: sha,
            expiresAt: 1796503120n,
            payee: LAB,
          });
          return Response.json(
            build402Envelope({
              source: 'fixture',
              resource: 'https://bench402.kronzter.dev/runs',
              token: TOKEN,
              guard: GUARD,
              chainId: CHAIN_ID,
              jobId: body.jobId,
              firmwareSha256: sha,
              quote: built.quote,
              quoteHash: built.quoteHash,
            }),
            { status: 402 },
          );
        }
        return Response.json({ jobId: 'p2-m3-rec-02', status: 'running', reservation: { runId: '2' } }, { status: 202 });
      }
      if (url.endsWith('/runs/p2-m3-rec-02')) {
        return Response.json({ jobId: 'p2-m3-rec-02', status: 'completed', outcome: 'FAIL' });
      }
      throw Error(`Unexpected fetch ${url}`);
    }) as typeof fetch;

    const pDir = join(dir, 'p-rec');
    await assert.rejects(
      buyHardwareRun({
        name: 'bench402.eth',
        ensReader: makeEnsReader(),
        chain: recAdapter,
        purchaseDir: pDir,
        image: 'buggy',
        jobId: 'p2-m3-rec-02',
        admittedSha256: sha,
        sessionId: 1n,
        fetcher: recFetcher,
        pollIntervalMs: 1,
      }),
      /Pending/,
    );

    const recovered = await buyHardwareRun({
      name: 'bench402.eth',
      ensReader: makeEnsReader(),
      chain: recAdapter,
      purchaseDir: pDir,
      image: 'buggy',
      jobId: 'p2-m3-rec-02',
      admittedSha256: sha,
      sessionId: 1n,
      fetcher: recFetcher,
      pollIntervalMs: 1,
    });
    assert.equal(recovered.runId, '2');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('buyerClaimTimeout and buyerCloseSession work when lab HTTP /health returns 530', async () => {
  const { adapter } = makeFakeChain();
  let runStatus = 1;
  adapter.getChainTime = async () => 1796503240n;
  adapter.getRun = async () => ({ sessionId: 3n, leaseDeadline: 1796503240n, status: runStatus });
  adapter.getSession = async () => ({
    buyer: BUYER,
    available: 40_000n,
    expiresAt: 1796503200n,
    runCount: 1,
    liveReservations: 0,
    closed: false,
  });
  adapter.claimTimeout = async () => {
    runStatus = 4;
    return { hash: `0x${'66'.repeat(32)}` };
  };
  adapter.closeSession = async () => ({ hash: `0x${'77'.repeat(32)}`, returnedAmount: 40_000n });

  const offlineFetcher = (async () => new Response('Tunnel offline', { status: 530 })) as typeof fetch;
  const ensReader = makeEnsReader();

  const timedOut = await buyerClaimTimeout({ name: 'bench402.eth', ensReader, chain: adapter, runId: 3n, fetcher: offlineFetcher });
  assert.equal(timedOut.finalStatus, 4);

  const closed = await buyerCloseSession({ name: 'bench402.eth', ensReader, chain: adapter, sessionId: 3n, fetcher: offlineFetcher });
  assert.equal(closed.returnedAmount, '40000');
});

test('precheckFirmware retries transient UNAVAILABLE, returns REJECTED cleanly, and built buyHardwareRun + simulateThirdAttemptCap enforce bindings', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bench402-buyer-m4-'));
  try {
    const pinnedBase = '8354774b399a10b85958f195bffe9b5774083665';
    const builtSha = 'e'.repeat(64);
    const { createHash } = await import('node:crypto');
    const diffSha = createHash('sha256').update('').digest('hex');
    const rejDiffSha = createHash('sha256').update('reject-me').digest('hex');
    const buildId = 'build-8354774b399a-e3b0c44298fc1c14';
    let buildAttempts = 0;
    let overrideBuildResp: Record<string, unknown> | null = null;

    const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/health')) return Response.json({ ...health, hardwareDispatchAvailable: true });
      if (url.endsWith('/builds') && init?.method === 'POST') {
        const headers = new Headers(init.headers);
        assert.equal(headers.get('authorization'), 'Bearer build-secret');
        if (overrideBuildResp) {
          const resp = overrideBuildResp;
          overrideBuildResp = null;
          return Response.json(resp);
        }
        const body = JSON.parse(String(init.body)) as { base: string; diff: string };
        buildAttempts += 1;
        if (body.diff === 'reject-me') {
          return new Response(
            JSON.stringify({
              buildId,
              base: body.base,
              diffSha256: rejDiffSha,
              status: 'REJECTED',
              reason: { code: 'DIFF_POLICY', detail: 'bad diff' },
            }),
            { status: 422 },
          );
        }
        if (buildAttempts === 1) {
          return new Response(
            JSON.stringify({
              buildId,
              base: body.base,
              diffSha256: diffSha,
              status: 'UNAVAILABLE',
              reason: { code: 'BUILD_BUSY', detail: 'busy' },
            }),
            { status: 503 },
          );
        }
        return Response.json({
          buildId,
          base: body.base,
          diffSha256: diffSha,
          status: 'ADMITTED',
          imageSha256: builtSha,
        });
      }
      if (url.endsWith('/runs') && init?.method === 'POST') {
        const headers = new Headers(init.headers);
        if (!headers.get('x-payment')) {
          const body = JSON.parse(String(init.body)) as {
            jobId: string;
            sessionId: string;
            image: string;
            buildId?: string;
            simulationOnly?: boolean;
          };
          assert.equal(body.image, 'built');
          assert.equal(body.buildId, buildId);
          const built = buildBleAdvQuote({
            chainId: CHAIN_ID,
            guard: GUARD,
            quoteId: `0x${'aa'.repeat(32)}`,
            sessionId: BigInt(body.sessionId),
            buyer: BUYER,
            jobId: body.jobId,
            firmwareSha256: builtSha,
            expiresAt: 1796503120n,
            payee: LAB,
          });
          return new Response(
            JSON.stringify(
              build402Envelope({
                source: 'hardware',
                resource: 'https://bench402.kronzter.dev/runs',
                token: TOKEN,
                guard: GUARD,
                chainId: CHAIN_ID,
                jobId: body.jobId,
                firmwareSha256: builtSha,
                quote: built.quote,
                quoteHash: built.quoteHash,
              }),
            ),
            { status: 402 },
          );
        }
        return Response.json({ jobId: 'p2-m4-built-buy-01', status: 'running', reservation: { runId: '1' } }, { status: 202 });
      }
      if (url.endsWith('/runs/p2-m4-built-buy-01')) {
        return Response.json({ jobId: 'p2-m4-built-buy-01', status: 'completed', outcome: 'PASS' });
      }
      throw Error(`Unexpected fetch ${url}`);
    }) as typeof fetch;

    const ensReader = makeEnsReader();
    const rej = await precheckFirmware({
      name: 'bench402.eth',
      ensReader,
      base: pinnedBase,
      diff: 'reject-me',
      buildAuthToken: 'build-secret',
      fetcher,
      retryDelayMs: 1,
    });
    assert.equal(rej.status, 'REJECTED');
    assert.equal(rej.reason?.code, 'DIFF_POLICY');

    buildAttempts = 0;
    const adm = await precheckFirmware({
      name: 'bench402.eth',
      ensReader,
      base: pinnedBase,
      diff: '',
      buildAuthToken: 'build-secret',
      fetcher,
      retryUnavailableAttempts: 2,
      retryDelayMs: 1,
    });
    assert.equal(adm.status, 'ADMITTED');
    assert.equal(adm.imageSha256, builtSha);
    assert.equal(buildAttempts, 2);

    // Mismatched returned diffSha256 or base or invalid imageSha256 must fail closed
    overrideBuildResp = { buildId, base: pinnedBase, diffSha256: '0'.repeat(64), status: 'ADMITTED', imageSha256: builtSha };
    await assert.rejects(
      precheckFirmware({ name: 'bench402.eth', ensReader, base: pinnedBase, diff: '', buildAuthToken: 'build-secret', fetcher }),
      /diffSha256/i,
    );
    overrideBuildResp = { buildId, base: '1'.repeat(40), diffSha256: diffSha, status: 'ADMITTED', imageSha256: builtSha };
    await assert.rejects(
      precheckFirmware({ name: 'bench402.eth', ensReader, base: pinnedBase, diff: '', buildAuthToken: 'build-secret', fetcher }),
      /base/i,
    );
    overrideBuildResp = { buildId, base: pinnedBase, diffSha256: diffSha, status: 'ADMITTED', imageSha256: 'not-hex' };
    await assert.rejects(
      precheckFirmware({ name: 'bench402.eth', ensReader, base: pinnedBase, diff: '', buildAuthToken: 'build-secret', fetcher }),
      /imageSha256/i,
    );

    const { adapter, calls } = makeFakeChain();
    const runRes = await buyHardwareRun({
      name: 'bench402.eth',
      ensReader,
      chain: adapter,
      purchaseDir: join(dir, 'purchases'),
      image: 'built',
      build: { buildId, base: pinnedBase, diffSha256: diffSha },
      admittedSha256: builtSha,
      jobId: 'p2-m4-built-buy-01',
      sessionId: 1n,
      fetcher,
      pollIntervalMs: 1,
    });
    assert.equal(runRes.runId, '1');
    assert.equal(calls.filter(c => c.startsWith('reserve:')).length, 1);

    // 3rd attempt cap simulation requires runCount >= 2 and exact RunCapExceeded() revert data (0xcd270357)
    adapter.getSession = async () => ({
      buyer: BUYER,
      available: 20_000n,
      expiresAt: 1796506600n,
      runCount: 2,
      liveReservations: 0,
      closed: false,
    });
    const capProof = await simulateThirdAttemptCap({
      name: 'bench402.eth',
      ensReader,
      chain: adapter,
      sessionId: 1n,
      image: 'built',
      build: { buildId, base: pinnedBase, diffSha256: diffSha },
      admittedSha256: builtSha,
      jobId: 'p2-m4-cap-sim-01',
      fetcher,
    });
    assert.equal(capProof.decodedError, 'RunCapExceeded');
    assert.equal(capProof.returnData, '0xcd270357');
    assert.equal(calls.filter(c => c.startsWith('reserve:')).length, 1); // no broadcast!

    // Wrong revert selector must be rejected
    adapter.simulateReserve = async guard => ({
      to: guard,
      from: BUYER,
      calldata: '0x1234' as Hex,
      height: 2100400,
      blockTime: 1796532000n,
      status: 0 as const,
      returnData: '0xdeadbeef' as Hex,
      decodedError: 'OtherError',
    });
    await assert.rejects(
      simulateThirdAttemptCap({
        name: 'bench402.eth',
        ensReader,
        chain: adapter,
        sessionId: 1n,
        image: 'built',
        build: { buildId, base: pinnedBase, diffSha256: diffSha },
        admittedSha256: builtSha,
        jobId: 'p2-m4-cap-sim-bad',
        fetcher,
      }),
      /RunCapExceeded/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
