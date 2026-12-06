import { describe, expect, it } from 'vitest';
import {
  validateChainProofs,
  validateJoinedPaidReplay,
  validateProvenanceJoin,
  validateTransactionProof,
} from './provenance.ts';
import { BENCH_PUBLIC_DATA } from './publicData.ts';
import type { JoinedPaidReplay, OnChainTransactionProof, RecordedObservation } from './types.ts';

function makePaidObservation(): RecordedObservation {
  return {
    kind: 'recorded',
    id: 'm3-paid-fail',
    label: 'M3 Paid FAIL',
    isPreparedRepair: false,
    sourcePath: 'evidence/p2/3/drill-2-paid-fail.json',
    testedRevision: '604df44',
    environment: 'LIVE_HARDWARE + LIVE_TESTNET',
    captureTime: '2026-12-05T22:09:56.533Z',
    record: {
      version: 1,
      source: 'hardware',
      command: 'run',
      jobId: 'p2-m3-live-fail-01',
      recipe: 'ble.adv',
      expectedName: 'LabSensor',
      outcome: 'FAIL',
      flashedSha256: '517025618dc1329f5cef76d0f81ad21e9f6be087c8cf39beeace1585bb06d58c',
      boards: {
        benchId: 'bench402-01',
        dutSerialId: '48A03DE15D6DEF1196E7CEA7C169B110',
        instrumentSerialId: '1E368FA51D6DEF11A650CDA7C169B110',
        dutAddress: '94:A9:90:1C:80:52',
      },
      control: { goldenBeaconSeen: true },
      capture: {
        startedAt: '2026-12-05T22:09:56.533Z',
        durationMs: 5000,
        primaryPackets: [
          {
            offsetMs: 218,
            advertiser: '94:A9:90:1C:80:52',
            payloadHex: '020106',
          },
        ],
      },
      uart: { excerpt: 'advertising started' },
      finding: {
        code: 'ADV_NAME_MISSING',
        detail: 'Primary advertisement contains flags and no local name.',
      },
    },
    payment: {
      sessionId: '3',
      runId: '3',
      jobId: 'p2-m3-live-fail-01',
      admittedSha256: '517025618dc1329f5cef76d0f81ad21e9f6be087c8cf39beeace1585bb06d58c',
      amountAtomic: '20000',
      tokenSymbol: 'TestUSD',
      quoteHash: '0xf4af23f8b779ed36039ed93a26bf12a21bf6c7b6d0b72eb6ec1afa962a520582',
      reserveTx: '00f80a9c7a269f6d6caf9bbc8159728b37b8413b3cfbb46e45dfe0318d066cd6',
      terminalKind: 'settlement',
      terminalState: 'committed',
      terminalTx: '2e256008af1373709af7781430a18ac93e997944edeb88531ac0730cb95786c8',
      digestHash: '0x8519343f3d4099f588d3a65952ed4da9f99224074a0d8af116364ffa40141c11',
      reservationSessionId: '3',
      reservationRunId: '3',
      settlementRunId: '3',
      settlementJobId: 'p2-m3-live-fail-01',
      quoteJobId: 'p2-m3-live-fail-01',
      quoteSessionId: '3',
    },
  };
}

describe('validateProvenanceJoin', () => {
  it('accepts a valid paid observation with matching job, digest, run, and session', () => {
    expect(() => validateProvenanceJoin(makePaidObservation())).not.toThrow();
  });

  it('allows a hardware-only observation with no payment fields', () => {
    const hwOnly = makePaidObservation();
    hwOnly.environment = 'LIVE_HARDWARE';
    delete hwOnly.payment;
    expect(() => validateProvenanceJoin(hwOnly)).not.toThrow();
  });

  it('rejects a join with mismatched jobId in receipt or quote', () => {
    const wrongSettlementJob = makePaidObservation();
    wrongSettlementJob.payment!.settlementJobId = 'p2-m3-other-job';
    expect(() => validateProvenanceJoin(wrongSettlementJob)).toThrow(/job/i);

    const wrongQuoteJob = makePaidObservation();
    wrongQuoteJob.payment!.quoteJobId = 'p2-m3-other-job';
    expect(() => validateProvenanceJoin(wrongQuoteJob)).toThrow(/job/i);
  });

  it('rejects a join with mismatched image digest between flashedSha256 and admittedSha256', () => {
    const wrongDigest = makePaidObservation();
    wrongDigest.payment!.admittedSha256 = '0'.repeat(64);
    expect(() => validateProvenanceJoin(wrongDigest)).toThrow(/digest/i);
  });

  it('rejects a join with mismatched on-chain runId', () => {
    const wrongRun = makePaidObservation();
    wrongRun.payment!.settlementRunId = '99';
    expect(() => validateProvenanceJoin(wrongRun)).toThrow(/run/i);
  });

  it('rejects a join with mismatched sessionId', () => {
    const wrongSession = makePaidObservation();
    wrongSession.payment!.reservationSessionId = '99';
    expect(() => validateProvenanceJoin(wrongSession)).toThrow(/session/i);
  });
});

function makeJoinedPaidReplay(): JoinedPaidReplay {
  const fail = makePaidObservation();
  fail.id = 'm5-paid-fail';
  fail.payment!.sessionId = '4';
  fail.payment!.quoteSessionId = '4';
  fail.payment!.reservationSessionId = '4';
  fail.payment!.runId = '4';
  fail.payment!.reservationRunId = '4';
  fail.payment!.settlementRunId = '4';

  const pass = makePaidObservation();
  pass.id = 'm5-paid-pass';
  pass.record.jobId = 'p2-m5-live-pass-01';
  pass.record.outcome = 'PASS';
  pass.record.flashedSha256 = 'a'.repeat(64);
  pass.record.capture!.primaryPackets = [
    {
      offsetMs: 210,
      advertiser: '94:A9:90:1C:80:52',
      payloadHex: '0201060a094c616253656e736f72',
    },
  ];
  pass.record.finding = {
    code: 'ADV_NAME_MATCH',
    detail: 'Primary advertisement contains Complete Local Name LabSensor.',
  };
  pass.payment!.sessionId = '4';
  pass.payment!.quoteSessionId = '4';
  pass.payment!.reservationSessionId = '4';
  pass.payment!.runId = '5';
  pass.payment!.reservationRunId = '5';
  pass.payment!.settlementRunId = '5';
  pass.payment!.jobId = 'p2-m5-live-pass-01';
  pass.payment!.quoteJobId = 'p2-m5-live-pass-01';
  pass.payment!.settlementJobId = 'p2-m5-live-pass-01';
  pass.payment!.admittedSha256 = 'a'.repeat(64);
  pass.build = {
    baseCommit: '8354774b399a10b85958f195bffe9b5774083665',
    diffSha256: 'b'.repeat(64),
    imageSha256: 'a'.repeat(64),
    patchText: '--- a/firmware/example/main/ble_adv.c\n+++ b/firmware/example/main/ble_adv.c\n@@ -1 +1 @@\n-old\n+new\n',
    sourcePath: 'evidence/p2/5/agent-repair-build.json',
  };

  return {
    fail,
    pass,
    capProof: {
      sessionId: '4',
      simulationOnly: true,
      revertName: 'RunCapExceeded',
      revertData: '0xcd270357',
      runCount: 2,
      remainingAtomic: '20000',
      quoteHash: '0x' + 'cc'.repeat(32),
      calldata: '0xdeadbeef',
    },
    physicalCount: {
      sinceUtc: '2026-12-06T12:00:00Z',
      count: 2,
      jobIds: ['p2-m3-live-fail-01', 'p2-m5-live-pass-01'],
      digests: [
        '517025618dc1329f5cef76d0f81ad21e9f6be087c8cf39beeace1585bb06d58c',
        'a'.repeat(64),
      ],
    },
    preparedPatchTexts: ['--- prepared\n+++ prepared\n'],
    preparedImageDigests: ['f'.repeat(64)],
  };
}

describe('validateJoinedPaidReplay', () => {
  it('accepts a joined paid FAIL + agent-authored PASS + cap proof + physical count', () => {
    expect(() => validateJoinedPaidReplay(makeJoinedPaidReplay())).not.toThrow();
  });

  it('rejects a cross-session pair', () => {
    const replay = makeJoinedPaidReplay();
    replay.pass.payment!.sessionId = '5';
    replay.pass.payment!.quoteSessionId = '5';
    replay.pass.payment!.reservationSessionId = '5';
    expect(() => validateJoinedPaidReplay(replay)).toThrow(/cross-session|session/i);
  });

  it('rejects a substituted build or flashed digest', () => {
    const replay = makeJoinedPaidReplay();
    replay.pass.build!.imageSha256 = 'c'.repeat(64);
    expect(() => validateJoinedPaidReplay(replay)).toThrow(/digest/i);
  });

  it('rejects a prepared repair presented as an agent edit', () => {
    const flagged = makeJoinedPaidReplay();
    flagged.pass.isPreparedRepair = true;
    expect(() => validateJoinedPaidReplay(flagged)).toThrow(/prepared repair/i);

    const matchingPatch = makeJoinedPaidReplay();
    matchingPatch.pass.build!.patchText = '--- prepared\n+++ prepared\n';
    expect(() => validateJoinedPaidReplay(matchingPatch)).toThrow(/prepared repair/i);

    const matchingDigest = makeJoinedPaidReplay();
    matchingDigest.pass.record.flashedSha256 = 'f'.repeat(64);
    matchingDigest.pass.payment!.admittedSha256 = 'f'.repeat(64);
    matchingDigest.pass.build!.imageSha256 = 'f'.repeat(64);
    matchingDigest.physicalCount.digests[1] = 'f'.repeat(64);
    expect(() => validateJoinedPaidReplay(matchingDigest)).toThrow(/prepared repair/i);
  });

  it('rejects cap proof or physical count mismatch', () => {
    const badCap = makeJoinedPaidReplay();
    badCap.capProof.sessionId = '9';
    expect(() => validateJoinedPaidReplay(badCap)).toThrow(/cap/i);

    const badCount = makeJoinedPaidReplay();
    badCount.physicalCount.count = 3;
    expect(() => validateJoinedPaidReplay(badCount)).toThrow(/count/i);
  });
});

describe('validateTransactionProof and validateChainProofs', () => {
  const validTx: OnChainTransactionProof = {
    stage: 'reserve',
    label: 'Reserve Run',
    network: 'tachi-signet-1',
    hash: '3d362dc80700e6fe39f58535ffe3bba8b3fd576776d3ffe4d4eb780fb6f74798',
    explorerUrl:
      'https://signet.tachibtcscan.com/tx/3d362dc80700e6fe39f58535ffe3bba8b3fd576776d3ffe4d4eb780fb6f74798',
    contract: '0xef65be3595288ea84e261c83da91c860bc411094',
    sender: '0x791dac27b928c6e5d44aed88e1e47521a16f1eb4',
    state: 'committed',
    blockHeight: '2104994',
    status: 1,
    events: [],
    logs: [],
  };

  it('rejects a transaction proof whose explorerUrl does not match its network and hash', () => {
    expect(() => validateTransactionProof(validTx, 'test')).not.toThrow();
    expect(() =>
      validateTransactionProof(
        { ...validTx, explorerUrl: 'https://signet.tachibtcscan.com/tx/deadbeef' },
        'test',
      ),
    ).toThrow(/explorerUrl mismatch/i);
  });

  it('rejects a committed transaction proof with status != 1 or invalid blockHeight', () => {
    expect(() => validateTransactionProof({ ...validTx, status: 0 }, 'test')).toThrow(/status=0/i);
    expect(() => validateTransactionProof({ ...validTx, blockHeight: '0' }, 'test')).toThrow(
      /blockHeight/i,
    );
  });

  it('validates checked-in BENCH_PUBLIC_DATA chainProofs', () => {
    expect(() => validateChainProofs(BENCH_PUBLIC_DATA.chainProofs)).not.toThrow();
  });
});
