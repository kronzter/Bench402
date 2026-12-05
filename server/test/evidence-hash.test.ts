import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Address, Hex } from 'viem';
import { getHardwareProfileSync, type BenchIntent } from '../src/bench-record.ts';
import { hashJobId } from '../src/runs-protocol.ts';
import {
  freezeEvidenceRecord,
  freezeRefundReasonRecord,
  rehashFrozenFile,
} from '../src/evidence-hash.ts';
import p1Fail from '../../evidence/p1/2/jobs/p1-m2-buggy-03/result.json' with { type: 'json' };
import p1Pass from '../../evidence/p1/2/jobs/p1-m2-fixed-03/result.json' with { type: 'json' };
import p1BOut from '../../evidence/p1/2/jobs/p1-m2-b-out-01/result.json' with { type: 'json' };
import p1BPulled from '../../evidence/p1/2/jobs/p1-m2-b-pulled-02/result.json' with { type: 'json' };

const GUARD = '0xef65be3595288ea84e261c83da91c860bc411094' as Address;
const BUYER = '0x791dac27b928c6e5d44aed88e1e47521a16f1eb4' as Address;
const LAB = '0x588311914d94e9dbef6e4d63961899ac8804dd37' as Address;

function makeReservation(jobId: string, runId: string) {
  return {
    guard: GUARD,
    chainId: '1413695561',
    sessionId: '1',
    runId,
    reserveTx: `0x${'aa'.repeat(32)}`,
    quoteHash: `0x${'bb'.repeat(32)}` as Hex,
    buyer: BUYER,
    payee: LAB,
    amount: '20000',
    jobId,
    jobIdHash: hashJobId(jobId),
  };
}

test('freezes PASS and FAIL P1 hardware records, persists before signing, and rehashes identically after restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bench402-ev-'));
  try {
    const profile = getHardwareProfileSync();
    for (const [label, tpl, image] of [
      ['fail', p1Fail, 'buggy'],
      ['pass', p1Pass, 'fixed'],
    ] as const) {
      const intent: BenchIntent = {
        jobId: tpl.jobId,
        recipe: 'ble.adv',
        expectedName: 'LabSensor',
        image,
        imagePath: `/approved/${image}.bin`,
        admittedSha256: tpl.flashedSha256,
        expectedSource: 'hardware',
        benchId: profile.benchId,
      };
      const frozenPath = join(dir, `${label}.evidence.frozen.json`);
      const res = await freezeEvidenceRecord({
        outPath: frozenPath,
        reservation: makeReservation(tpl.jobId, label === 'fail' ? '1' : '2'),
        intent,
        profile,
        record: tpl,
      });
      assert.equal(res.outcome, tpl.outcome);
      assert.match(res.evidenceHash, /^0x[0-9a-f]{64}$/);
      // Rehash from disk as after restart and receipt publication
      const rehashed = await rehashFrozenFile(frozenPath);
      assert.equal(rehashed.hash, res.evidenceHash);
      const raw = await readFile(frozenPath, 'utf8');
      assert.equal(raw.includes('imagePath'), false);
      assert.equal(raw.includes('settledAt'), false);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('freezes partial INFRA_ERROR P1 records (missing capture / missing flashedSha256) and rejects malformed records', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bench402-refund-'));
  try {
    const profile = getHardwareProfileSync();
    for (const [label, tpl] of [
      ['b-out', p1BOut],
      ['b-pulled', p1BPulled],
    ] as const) {
      const intent: BenchIntent = {
        jobId: tpl.jobId,
        recipe: 'ble.adv',
        expectedName: 'LabSensor',
        image: 'buggy',
        imagePath: '/approved/buggy.bin',
        admittedSha256: p1Fail.flashedSha256,
        expectedSource: 'hardware',
        benchId: profile.benchId,
      };
      const frozenPath = join(dir, `${label}.refund.frozen.json`);
      const res = await freezeRefundReasonRecord({
        outPath: frozenPath,
        reservation: makeReservation(tpl.jobId, '3'),
        approvedSha256: p1Fail.flashedSha256,
        code: tpl.finding.code,
        detail: tpl.finding.detail,
        intent,
        profile,
        record: tpl,
      });
      assert.equal(res.code, tpl.finding.code);
      assert.match(res.reasonHash, /^0x[0-9a-f]{64}$/);
      assert.equal((await rehashFrozenFile(frozenPath)).hash, res.reasonHash);
    }

    // Malformed evidence (corrupted packet hex) is refused before freezing
    const badRecord = structuredClone(p1Fail);
    badRecord.capture.primaryPackets[0].payloadHex = 'not-hex';
    await assert.rejects(
      freezeEvidenceRecord({
        outPath: join(dir, 'bad.evidence.frozen.json'),
        reservation: makeReservation(p1Fail.jobId, '4'),
        intent: {
          jobId: p1Fail.jobId,
          recipe: 'ble.adv',
          expectedName: 'LabSensor',
          image: 'buggy',
          imagePath: '/approved/buggy.bin',
          admittedSha256: p1Fail.flashedSha256,
          expectedSource: 'hardware',
          benchId: profile.benchId,
        },
        profile,
        record: badRecord,
      }),
      /Invalid bench v1 record/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
