import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Address, Hex } from 'viem';
import type { BuyerChainAdapter } from '../src/buyer.ts';
import type { EnsReader } from '../src/discovery.ts';
import { PINNED_EXAMPLE_BASE } from '../src/bench-record.ts';
import { createJudgeService } from '../src/judge-service.ts';
import { createBrowserAgentRunner, type AgentModelClient } from '../src/browser-agent.ts';

const TOKEN = '0x1a5bb9e9a5bbafc2798252174244488252ec132e' as Address;
const GUARD = '0xef65be3595288ea84e261c83da91c860bc411094' as Address;
const LAB = '0x588311914d94e9dbef6e4d63961899ac8804dd37' as Address;
const BUYER = '0x791dac27b928c6e5d44aed88e1e47521a16f1eb4' as Address;

function makeMockEns(): EnsReader {
  return {
    async getChainId() {
      return 11155111;
    },
    async hasReceivingAddress() {
      return true;
    },
    async getEnsText({ key }) {
      if (key === 'agent-endpoint[http]') return 'https://bench402.kronzter.dev/health';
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

function makeFakeChain(balance = 240000n): BuyerChainAdapter {
  let nextSession = 30n;
  return {
    chainId: 0x54434849n,
    buyerAddress: BUYER,
    async getChainTime() {
      return 1800000000n;
    },
    async getTokenDecimals() {
      return 6;
    },
    async getTokenBalance() {
      return balance;
    },
    async getTokenAllowance() {
      return 60000n;
    },
    async getGuardConfig() {
      return { token: TOKEN, lab: LAB, leaseDuration: 240n };
    },
    async getSession() {
      return { buyer: BUYER, available: 60000n, expiresAt: 1800003600n, runCount: 0, liveReservations: 0, closed: false };
    },
    async getRun() {
      return { sessionId: 30n, leaseDeadline: 1800000240n, status: 1 };
    },
    async approveToken() {
      return { hash: '0x' + 'aa'.repeat(32) };
    },
    async openSession(_g, expiresAt) {
      const sessionId = nextSession++;
      balance -= 60000n;
      return { hash: '0x' + 'bb'.repeat(32), sessionId, budget: 60000n, expiresAt };
    },
    async reserve() {
      return { hash: '0x' + 'cc'.repeat(32), runId: 1n, sessionId: 30n, leaseDeadline: 1800000240n, quoteHash: ('0x' + '11'.repeat(32)) as Hex };
    },
    async claimTimeout() {
      return { hash: '0x' + 'dd'.repeat(32) };
    },
    async closeSession() {
      return { hash: '0x' + 'ee'.repeat(32), returnedAmount: 60000n };
    },
    async simulateReserve() {
      return { to: GUARD, from: BUYER, calldata: '0x' as Hex, blockTime: 1800000000n, status: 0, returnData: '0xcd270357' as Hex, decodedError: 'RunCapExceeded' };
    },
  };
}

test('concurrent visitors serialize, Busy health is surfaced, and refunded INFRA_ERROR preserves remaining TestUSD', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'judge-edge-'));
  try {
    const repoDir = join(dir, 'repo');
    await mkdir(join(repoDir, 'firmware/example/main'), { recursive: true });
    await writeFile(
      join(repoDir, 'firmware/example/main/ble_adv.c'),
      'static void advertise(void) { struct ble_hs_adv_fields fields = {0}; ble_gap_adv_set_fields(&fields); }\n',
    );

    let healthMode: 'Available' | 'Busy' = 'Busy';
    const order: string[] = [];

    let turn = 0;
    const model: AgentModelClient = {
      async generateTurn() {
        turn += 1;
        if (turn === 1) {
          return {
            functionCalls: [
              { id: '1', name: 'precheck_firmware', args: { diff: '' } },
              { id: '2', name: 'run_on_hardware', args: { buildId: 'b-1' } },
            ],
          };
        }
        return { text: 'Done after infra refund' };
      },
    };

    const runner = createBrowserAgentRunner({
      ensReader: makeMockEns(),
      buildAuthToken: 'tok',
      pinnedBase: PINNED_EXAMPLE_BASE,
      challengeSourceDir: repoDir,
      model,
      ops: {
        async resolveLab() {
          return {};
        },
        async precheck() {
          return { status: 'ADMITTED', buildId: 'b-1', base: PINNED_EXAMPLE_BASE, diffSha256: '1'.repeat(64), imageSha256: '2'.repeat(64) };
        },
        async runOnHardware() {
          return {
            jobId: 'p2-m5-refund-edge',
            runId: '1',
            outcome: 'INFRA_ERROR',
            findingCode: 'CAPTURE_INTERRUPTED',
            findingDetail: 'Scanner disconnected',
            paymentState: 'refunded',
          };
        },
        async simulateCap() {
          throw Error('unused');
        },
      },
    });

    const svc = createJudgeService({
      storeDir: join(dir, 'judge'),
      operationsDir: join(dir, 'ops'),
      labName: 'bench402.eth',
      ensReader: makeMockEns(),
      chain: makeFakeChain(),
      maxSponsoredSessions: 3,
      fetcher: (async () =>
        new Response(
          JSON.stringify({
            service: 'bench402',
            benchId: 'bench402-01',
            recipe: 'ble.adv',
            hardwareDispatchAvailable: true,
            availability: healthMode,
            lastCheckedAt: '2026-12-06T07:15:00.000Z',
          }),
          { status: 200 },
        )) as typeof fetch,
      runWorkflow: async (ctx) => {
        order.push(`start:${ctx.session.visitorSessionId}`);
        await runner(ctx);
        order.push(`end:${ctx.session.visitorSessionId}`);
      },
    });

    const busyAvail = await svc.getAvailability();
    assert.equal(busyAvail.status, 'Busy');
    assert.equal(busyAvail.liveSessionsAvailable, true);

    healthMode = 'Available';
    const [v1, v2] = await Promise.all([svc.createVisitorSession(), svc.createVisitorSession()]);
    assert.notEqual(v1.visitorSessionId, v2.visitorSessionId);
    assert.notEqual(v1.signetSessionId, v2.signetSessionId);

    const r1 = await svc.startWorkflow(v1.visitorSessionId);
    assert.equal(r1.measurements[0]?.paymentState, 'refunded');
    assert.equal(r1.remainingAtomic, '60000');
    assert.equal(r1.runCount, 1);
    assert.deepEqual(order, [`start:${v1.visitorSessionId}`, `end:${v1.visitorSessionId}`]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
