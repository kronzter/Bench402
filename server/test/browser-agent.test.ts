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

const BASE_C = `/* demo */
static void advertise(void)
{
    struct ble_hs_adv_fields fields = {0};
    fields.flags = BLE_HS_ADV_F_DISC_GEN | BLE_HS_ADV_F_BREDR_UNSUP;
    int rc = ble_gap_adv_set_fields(&fields);
}
`;

const FIXED_C = `/* demo */
static void advertise(void)
{
    struct ble_hs_adv_fields fields = {0};
    fields.flags = BLE_HS_ADV_F_DISC_GEN | BLE_HS_ADV_F_BREDR_UNSUP;
    const char *name = ble_svc_gap_device_name();
    fields.name = (const uint8_t *)name;
    fields.name_len = strlen(name);
    fields.name_is_complete = 1;
    int rc = ble_gap_adv_set_fields(&fields);
}
`;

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

function makeFakeChain(): BuyerChainAdapter {
  let available = 60000n;
  let runCount = 0;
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
      return 120000n;
    },
    async getTokenAllowance() {
      return 60000n;
    },
    async getGuardConfig() {
      return { token: TOKEN, lab: LAB, leaseDuration: 240n };
    },
    async getSession() {
      return {
        buyer: BUYER,
        available,
        expiresAt: 1800003600n,
        runCount,
        liveReservations: 0,
        closed: false,
      };
    },
    async getRun() {
      return { sessionId: 4n, leaseDeadline: 1800000240n, status: 2 };
    },
    async approveToken() {
      return { hash: '0x' + 'aa'.repeat(32) };
    },
    async openSession() {
      return { hash: '0x' + 'bb'.repeat(32), sessionId: 4n, budget: 60000n, expiresAt: 1800003600n };
    },
    async reserve() {
      runCount += 1;
      available -= 20000n;
      return {
        hash: '0x' + String(runCount).repeat(64).slice(0, 64),
        runId: BigInt(runCount),
        sessionId: 4n,
        leaseDeadline: 1800000240n,
        quoteHash: ('0x' + '11'.repeat(32)) as Hex,
      };
    },
    async claimTimeout() {
      return { hash: '0x' + 'cc'.repeat(32) };
    },
    async closeSession() {
      return { hash: '0x' + 'dd'.repeat(32), returnedAmount: available };
    },
    async simulateReserve() {
      return {
        to: GUARD,
        from: BUYER,
        calldata: '0xdeadbeef' as Hex,
        height: 2100501,
        blockTime: 1800000010n,
        status: 0,
        returnData: '0xcd270357' as Hex,
        decodedError: 'RunCapExceeded',
      };
    },
  };
}

test('browser-agent executes baseline FAIL -> free REJECTED -> repaired PASS -> cap check, blocks path traversal, and sanitizes secrets', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'browser-agent-'));
  try {
    const repoDir = join(dir, 'repo');
    await mkdir(join(repoDir, 'firmware/example/main'), { recursive: true });
    await writeFile(join(repoDir, 'firmware/example/main/ble_adv.c'), BASE_C);
    await writeFile(join(repoDir, '.env'), 'SUPER_SECRET_KEY=do_not_leak\n');

    let turn = 0;
    const model: AgentModelClient = {
      async generateTurn({ contents }) {
        turn += 1;
        // Verify tool responses never leak secret token
        const serialized = JSON.stringify(contents);
        assert.equal(serialized.includes('secret-build-token-xyz'), false);

        if (turn === 1) {
          return {
            functionCalls: [
              { id: 'c1', name: 'read_challenge_file', args: { path: '../../.env' } },
              { id: 'c2', name: 'read_challenge_file', args: { path: 'firmware/example/main/ble_adv.c' } },
              { id: 'c3', name: 'precheck_firmware', args: { diff: '' } },
            ],
          };
        }
        if (turn === 2) {
          return {
            functionCalls: [
              { id: 'c4', name: 'run_on_hardware', args: { buildId: 'b-baseline' } },
            ],
          };
        }
        if (turn === 3) {
          return {
            functionCalls: [
              { id: 'c5', name: 'precheck_firmware', args: { diff: 'diff --git a/CMakeLists.txt b/CMakeLists.txt\n' } },
              { id: 'c6', name: 'edit_ble_adv', args: { content: FIXED_C } },
            ],
          };
        }
        if (turn === 4) {
          return {
            functionCalls: [
              { id: 'c7', name: 'precheck_firmware', args: { diff: 'USE_WORKSPACE_DIFF' } },
            ],
          };
        }
        if (turn === 5) {
          return {
            functionCalls: [
              { id: 'c8', name: 'run_on_hardware', args: { buildId: 'b-fixed' } },
            ],
          };
        }
        if (turn === 6) {
          return {
            functionCalls: [
              { id: 'c9', name: 'simulate_cap_check', args: { buildId: 'b-fixed' } },
            ],
          };
        }
        return { text: 'Completed FAIL -> repair -> PASS -> cap simulation.' };
      },
    };

    const runner = createBrowserAgentRunner({
      ensReader: makeMockEns(),
      buildAuthToken: 'secret-build-token-xyz',
      pinnedBase: PINNED_EXAMPLE_BASE,
      challengeSourceDir: repoDir,
      model,
      redactedSecrets: ['secret-build-token-xyz'],
      ops: {
        async resolveLab() {
          return { name: 'bench402.eth', health: { hardwareDispatchAvailable: true } };
        },
        async precheck({ diff }) {
          if (diff.includes('CMakeLists.txt')) {
            return {
              status: 'REJECTED',
              base: PINNED_EXAMPLE_BASE,
              diffSha256: '1'.repeat(64),
              reason: { code: 'DIFF_POLICY', detail: 'only firmware/example/main/ble_adv.c may change' },
            };
          }
          if (diff === '') {
            return {
              status: 'ADMITTED',
              buildId: 'b-baseline',
              base: PINNED_EXAMPLE_BASE,
              diffSha256: '2'.repeat(64),
              imageSha256: 'a'.repeat(64),
            };
          }
          return {
            status: 'ADMITTED',
            buildId: 'b-fixed',
            base: PINNED_EXAMPLE_BASE,
            diffSha256: '3'.repeat(64),
            imageSha256: 'b'.repeat(64),
          };
        },
        async runOnHardware({ buildId }) {
          if (buildId === 'b-baseline') {
            return {
              jobId: 'p2-m5-fail-01',
              runId: '1',
              outcome: 'FAIL',
              findingCode: 'ADV_NAME_MISSING',
              findingDetail: 'Name missing',
              admittedSha256: 'a'.repeat(64),
              flashedSha256: 'a'.repeat(64),
              primaryHex: '020106',
              uartExcerpt: 'advertising started',
              paymentState: 'settled',
              reserveTx: '0x' + '11'.repeat(32),
              terminalTx: '0x' + '22'.repeat(32),
            };
          }
          return {
            jobId: 'p2-m5-pass-02',
            runId: '2',
            outcome: 'PASS',
            findingCode: 'ADV_NAME_MATCH',
            findingDetail: 'Matched LabSensor',
            admittedSha256: 'b'.repeat(64),
            flashedSha256: 'b'.repeat(64),
            primaryHex: '0201060a094c616253656e736f72',
            uartExcerpt: 'advertising started',
            paymentState: 'settled',
            reserveTx: '0x' + '33'.repeat(32),
            terminalTx: '0x' + '44'.repeat(32),
          };
        },
        async simulateCap() {
          return {
            revertData: '0xcd270357',
            revertName: 'RunCapExceeded',
            quoteHash: '0x' + '55'.repeat(32),
            calldata: '0xdeadbeef',
            blockHeight: '2100501',
            benchExecutionCount: 2,
          };
        },
      },
    });

    const svc = createJudgeService({
      storeDir: join(dir, 'judge'),
      operationsDir: join(dir, 'ops'),
      labName: 'bench402.eth',
      ensReader: makeMockEns(),
      chain: makeFakeChain(),
      fetcher: (async () =>
        new Response(
          JSON.stringify({
            service: 'bench402',
            benchId: 'bench402-01',
            recipe: 'ble.adv',
            hardwareDispatchAvailable: true,
            availability: 'Available',
          }),
          { status: 200 },
        )) as typeof fetch,
      runWorkflow: runner,
    });

    const created = await svc.createVisitorSession();
    const done = await svc.startWorkflow(created.visitorSessionId);

    assert.equal(done.workflowStatus, 'completed');
    assert.equal(done.measurements.length, 2);
    assert.equal(done.measurements[0].outcome, 'FAIL');
    assert.equal(done.measurements[1].outcome, 'PASS');
    assert.equal(done.runCount, 2);
    assert.equal(done.spentAtomic, '40000');
    assert.equal(done.remainingAtomic, '20000');
    assert.match(done.proposedDiff ?? '', /fields\.name_is_complete = 1/);
    assert.equal(done.capSimulation?.revertData, '0xcd270357');
    assert.ok(done.timeline.some((e) => e.detail.includes('DIFF_POLICY')));
    assert.ok(done.timeline.some((e) => e.detail.includes('outside workspace') || e.detail.includes('blocked')));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('browser-agent failure after Run 1 preserves completed receipt and remaining budget', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'browser-agent-fail-'));
  try {
    const repoDir = join(dir, 'repo');
    await mkdir(join(repoDir, 'firmware/example/main'), { recursive: true });
    await writeFile(join(repoDir, 'firmware/example/main/ble_adv.c'), BASE_C);

    let turn = 0;
    const model: AgentModelClient = {
      async generateTurn() {
        turn += 1;
        if (turn === 1) {
          return {
            functionCalls: [
              { id: 'c1', name: 'precheck_firmware', args: { diff: '' } },
              { id: 'c2', name: 'run_on_hardware', args: { buildId: 'b-baseline' } },
            ],
          };
        }
        throw Error('Gemini 503 upstream timeout');
      },
    };

    const runner = createBrowserAgentRunner({
      ensReader: makeMockEns(),
      buildAuthToken: 'secret-build-token-xyz',
      pinnedBase: PINNED_EXAMPLE_BASE,
      challengeSourceDir: repoDir,
      model,
      ops: {
        async resolveLab() {
          return {};
        },
        async precheck() {
          return { status: 'ADMITTED', buildId: 'b-baseline', base: PINNED_EXAMPLE_BASE, diffSha256: '2'.repeat(64), imageSha256: 'a'.repeat(64) };
        },
        async runOnHardware() {
          return {
            jobId: 'p2-m5-fail-only',
            runId: '1',
            outcome: 'FAIL',
            findingCode: 'ADV_NAME_MISSING',
            findingDetail: 'Missing name',
            paymentState: 'pending',
          };
        },
        async simulateCap() {
          throw Error('not reached');
        },
      },
    });

    const svc = createJudgeService({
      storeDir: join(dir, 'judge'),
      operationsDir: join(dir, 'ops'),
      labName: 'bench402.eth',
      ensReader: makeMockEns(),
      chain: makeFakeChain(),
      fetcher: (async () =>
        new Response(
          JSON.stringify({
            service: 'bench402',
            benchId: 'bench402-01',
            recipe: 'ble.adv',
            hardwareDispatchAvailable: true,
            availability: 'Available',
          }),
          { status: 200 },
        )) as typeof fetch,
      runWorkflow: runner,
    });

    const created = await svc.createVisitorSession();
    const failed = await svc.startWorkflow(created.visitorSessionId);
    assert.equal(failed.workflowStatus, 'failed');
    assert.match(failed.errorMessage ?? '', /Gemini 503/);
    assert.equal(failed.measurements.length, 1);
    assert.equal(failed.measurements[0].paymentState, 'pending');
    assert.equal(failed.remainingAtomic, '40000');
    assert.equal(failed.runCount, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
