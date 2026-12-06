import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  FIXTURE_PROFILE,
  APPROVED_HARDWARE_DIGESTS,
  loadHardwareProfile,
  validateJobId,
  jobIdCanonicalKey,
  generateJobId,
  admitImage,
  createIntent,
  parseHealth,
  parseRun,
  parseBuild,
  parseCount,
  type BenchProfile,
  type BenchIntent,
} from '../src/bench-record.ts';
import passFixture from '../../schema/fixtures/bench-pass.json' with { type: 'json' };
import failFixture from '../../schema/fixtures/bench-fail.json' with { type: 'json' };
import buildEmptyLedFixture from '../../evidence/p1/4/local/build-led-empty-diff.json' with { type: 'json' };
import buildRepairLedFixture from '../../evidence/p1/4/local/build-repair-led.json' with { type: 'json' };
import buildRejectCmakeFixture from '../../evidence/p1/4/local/build-reject-cmake.json' with { type: 'json' };
import countLedFixture from '../../evidence/p1/4/local/count-led.json' with { type: 'json' };

function clone<T>(value: T): T {
  return structuredClone(value);
}

const fixtureIntentFixed: BenchIntent = createIntent({
  jobId: 'job-fixed',
  expectedName: 'LabSensor',
  image: 'fixed',
  source: 'fixture',
  profile: FIXTURE_PROFILE,
});

const fixtureIntentBuggy: BenchIntent = createIntent({
  jobId: 'job-buggy',
  expectedName: 'LabSensor',
  image: 'buggy',
  source: 'fixture',
  profile: FIXTURE_PROFILE,
});

test('health parsing accepts all three statuses and rejects invalid source/command/benchId/extra fields', () => {
  for (const status of ['READY', 'BUSY', 'UNAVAILABLE'] as const) {
    const parsed = parseHealth(
      {
        version: 1,
        source: 'fixture',
        command: 'health',
        status,
        benchId: FIXTURE_PROFILE.benchId,
      },
      FIXTURE_PROFILE,
    );
    assert.equal(parsed.status, status);
    assert.equal(parsed.benchId, FIXTURE_PROFILE.benchId);
  }

  const badHealthCases: Array<[string, Record<string, unknown>]> = [
    ['wrong source', { version: 1, source: 'hardware', command: 'health', status: 'READY', benchId: FIXTURE_PROFILE.benchId }],
    ['wrong command', { version: 1, source: 'fixture', command: 'run', status: 'READY', benchId: FIXTURE_PROFILE.benchId }],
    ['wrong benchId', { version: 1, source: 'fixture', command: 'health', status: 'READY', benchId: 'other-bench' }],
    ['unknown property', { version: 1, source: 'fixture', command: 'health', status: 'READY', benchId: FIXTURE_PROFILE.benchId, extra: 1 }],
    ['invalid status', { version: 1, source: 'fixture', command: 'health', status: 'OK', benchId: FIXTURE_PROFILE.benchId }],
  ];

  for (const [label, candidate] of badHealthCases) {
    assert.throws(() => parseHealth(candidate, FIXTURE_PROFILE), Error, `expected rejection for ${label}`);
  }
});

test('run parsing accepts PASS, FAIL, sparse INFRA_ERROR, and BUSY', () => {
  const pass = parseRun(clone(passFixture), fixtureIntentFixed, FIXTURE_PROFILE);
  assert.equal(pass.outcome, 'PASS');
  assert.equal(pass.finding.code, 'ADV_NAME_MATCH');
  assert.equal(pass.capture.primaryPackets.length, 1);
  assert.equal(pass.uart.excerpt, 'advertising started');

  const fail = parseRun(clone(failFixture), fixtureIntentBuggy, FIXTURE_PROFILE);
  assert.equal(fail.outcome, 'FAIL');
  assert.equal(fail.finding.code, 'ADV_NAME_MISSING');

  const sparseInfra = parseRun(
    {
      version: 1,
      source: 'fixture',
      command: 'run',
      jobId: 'job-buggy',
      recipe: 'ble.adv',
      expectedName: 'LabSensor',
      outcome: 'INFRA_ERROR',
      finding: { code: 'SCANNER_UNAVAILABLE', detail: 'scanner missing' },
      boards: {
        benchId: FIXTURE_PROFILE.benchId,
        dutSerialId: FIXTURE_PROFILE.dutSerialId,
        instrumentSerialId: FIXTURE_PROFILE.instrumentSerialId,
        dutAddress: FIXTURE_PROFILE.dutAddress,
      },
      control: { goldenBeaconSeen: false },
    },
    fixtureIntentBuggy,
    FIXTURE_PROFILE,
  );
  assert.equal(sparseInfra.outcome, 'INFRA_ERROR');
  assert.equal(sparseInfra.finding.code, 'SCANNER_UNAVAILABLE');
  assert.equal(sparseInfra.control?.goldenBeaconSeen, false);

  const minimalInfra = parseRun(
    {
      version: 1,
      source: 'fixture',
      command: 'run',
      jobId: 'job-buggy',
      recipe: 'ble.adv',
      expectedName: 'LabSensor',
      outcome: 'INFRA_ERROR',
      finding: { code: 'CAPTURE_INTERRUPTED', detail: 'aborted' },
    },
    fixtureIntentBuggy,
    FIXTURE_PROFILE,
  );
  assert.equal(minimalInfra.outcome, 'INFRA_ERROR');

  const busy = parseRun(
    {
      version: 1,
      source: 'fixture',
      command: 'run',
      jobId: 'job-fixed',
      recipe: 'ble.adv',
      expectedName: 'LabSensor',
      outcome: 'BUSY',
      finding: { code: 'BENCH_BUSY', detail: 'Another job holds the bench.' },
    },
    fixtureIntentFixed,
    FIXTURE_PROFILE,
  );
  assert.equal(busy.outcome, 'BUSY');
  assert.equal(busy.finding.code, 'BENCH_BUSY');
});

test('table-driven run mutations are rejected without coercion or property removal', () => {
  const mutations: Array<[string, (rec: Record<string, unknown>) => void]> = [
    ['jobId mismatch', (r) => { r.jobId = 'job-other'; }],
    ['jobId case mismatch', (r) => { r.jobId = 'Job-Fixed'; }],
    ['source mismatch', (r) => { r.source = 'hardware'; }],
    ['command mismatch', (r) => { r.command = 'health'; }],
    ['recipe mismatch', (r) => { r.recipe = 'ble.gatt'; }],
    ['expectedName mismatch', (r) => { r.expectedName = 'OtherSensor'; }],
    ['flashedSha256 mismatch', (r) => { r.flashedSha256 = 'c'.repeat(64); }],
    ['benchId mismatch', (r) => { (r.boards as Record<string, unknown>).benchId = 'wrong-bench'; }],
    ['dutSerialId mismatch', (r) => { (r.boards as Record<string, unknown>).dutSerialId = 'wrong-a'; }],
    ['instrumentSerialId mismatch', (r) => { (r.boards as Record<string, unknown>).instrumentSerialId = 'wrong-b'; }],
    ['dutAddress mismatch', (r) => { (r.boards as Record<string, unknown>).dutAddress = 'AA:BB:CC:DD:EE:FF'; }],
    ['packet advertiser mismatch', (r) => {
      ((r.capture as Record<string, unknown>).primaryPackets as Array<Record<string, unknown>>)[0].advertiser = 'AA:BB:CC:DD:EE:FF';
    }],
    ['window duration mismatch', (r) => { (r.capture as Record<string, unknown>).durationMs = 4000; }],
    ['offset exactly at window end', (r) => {
      ((r.capture as Record<string, unknown>).primaryPackets as Array<Record<string, unknown>>)[0].offsetMs = 5000;
    }],
    ['negative offset', (r) => {
      ((r.capture as Record<string, unknown>).primaryPackets as Array<Record<string, unknown>>)[0].offsetMs = -1;
    }],
    ['absent golden control on measurement', (r) => { delete r.control; }],
    ['goldenBeaconSeen false on measurement', (r) => { (r.control as Record<string, unknown>).goldenBeaconSeen = false; }],
    ['invalid startedAt date', (r) => { (r.capture as Record<string, unknown>).startedAt = '2026-02-30T00:00:00Z'; }],
    ['non-date string', (r) => { (r.capture as Record<string, unknown>).startedAt = 'not-a-date'; }],
    ['unknown top-level property', (r) => { r.unexpected = true; }],
    ['unknown nested property in finding', (r) => { (r.finding as Record<string, unknown>).extra = 'nope'; }],
    ['odd-length payloadHex', (r) => {
      ((r.capture as Record<string, unknown>).primaryPackets as Array<Record<string, unknown>>)[0].payloadHex = '02010';
    }],
    ['empty payloadHex', (r) => {
      ((r.capture as Record<string, unknown>).primaryPackets as Array<Record<string, unknown>>)[0].payloadHex = '';
    }],
    ['coercion attempt: string version', (r) => { r.version = '1'; }],
    ['coercion attempt: string offsetMs', (r) => {
      ((r.capture as Record<string, unknown>).primaryPackets as Array<Record<string, unknown>>)[0].offsetMs = '110';
    }],
  ];

  for (const [label, mutate] of mutations) {
    const candidate = clone(passFixture) as Record<string, unknown>;
    mutate(candidate);
    assert.throws(
      () => parseRun(candidate, fixtureIntentFixed, FIXTURE_PROFILE),
      Error,
      `expected rejection for mutation: ${label}`,
    );
  }
});

test('sparse INFRA_ERROR validates present optional fields and rejects mismatched flashedSha256/boards/window/offset', () => {
  const infraBase = {
    version: 1,
    source: 'fixture',
    command: 'run',
    jobId: 'job-buggy',
    recipe: 'ble.adv',
    expectedName: 'LabSensor',
    outcome: 'INFRA_ERROR',
    finding: { code: 'RESTORE_FAILED', detail: 'restore failed after capture' },
    flashedSha256: fixtureIntentBuggy.admittedSha256,
    boards: {
      benchId: FIXTURE_PROFILE.benchId,
      dutSerialId: FIXTURE_PROFILE.dutSerialId,
      instrumentSerialId: FIXTURE_PROFILE.instrumentSerialId,
      dutAddress: FIXTURE_PROFILE.dutAddress,
    },
    control: { goldenBeaconSeen: true },
    capture: {
      startedAt: '2026-01-01T00:00:00Z',
      durationMs: 5000,
      primaryPackets: [
        { offsetMs: 4999, advertiser: FIXTURE_PROFILE.dutAddress, payloadHex: '020106' },
      ],
    },
    uart: { excerpt: 'advertising started' },
  };

  const valid = parseRun(clone(infraBase), fixtureIntentBuggy, FIXTURE_PROFILE);
  assert.equal(valid.outcome, 'INFRA_ERROR');
  assert.equal(valid.capture?.primaryPackets.length, 1);

  const badDigest = clone(infraBase);
  badDigest.flashedSha256 = 'f'.repeat(64);
  assert.throws(() => parseRun(badDigest, fixtureIntentBuggy, FIXTURE_PROFILE), /flashedSha256|digest/i);

  const badOffset = clone(infraBase);
  badOffset.capture.primaryPackets[0].offsetMs = 5000;
  assert.throws(() => parseRun(badOffset, fixtureIntentBuggy, FIXTURE_PROFILE), /offset/i);

  const advNotSeenWithPacket = clone(infraBase);
  advNotSeenWithPacket.finding = { code: 'ADV_NOT_SEEN', detail: 'no packet seen' };
  assert.throws(() => parseRun(advNotSeenWithPacket, fixtureIntentBuggy, FIXTURE_PROFILE), /Invalid bench v1/);
});

test('job ID generation, length bounds, Windows reserved names, trailing dots, and case sensitivity', () => {
  const generated = generateJobId();
  assert.match(generated, /^p2-m2-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.equal(validateJobId(generated), generated);

  assert.equal(validateJobId('a'), 'a');
  assert.equal(validateJobId('a'.repeat(128)), 'a'.repeat(128));
  assert.throws(() => validateJobId(''), /job/i);
  assert.throws(() => validateJobId('a'.repeat(129)), /job/i);
  assert.throws(() => validateJobId('job.'), /trailing dot/i);
  assert.throws(() => validateJobId('job..'), /trailing dot/i);

  for (const reserved of ['CON', 'con', 'PRN', 'AUX', 'NUL', 'COM1', 'com9', 'LPT0', 'CON.txt', 'nul.json', 'com3.bin']) {
    assert.throws(() => validateJobId(reserved), /reserved/i, `expected ${reserved} rejected`);
  }

  assert.equal(validateJobId('CON1'), 'CON1');
  assert.equal(validateJobId('my-con'), 'my-con');
  assert.equal(jobIdCanonicalKey('JobCase-01'), jobIdCanonicalKey('jobcase-01'));
});

test('image admission binds fixture digests and hashes exact hardware manifest binaries', async () => {
  const hwProfile: BenchProfile = await loadHardwareProfile();
  assert.equal(hwProfile.source, 'hardware');
  assert.equal(hwProfile.benchId, 'bench402-01');
  assert.equal(hwProfile.windowMs, 5000);

  const fixBuggy = await admitImage('buggy', 'fixture');
  assert.equal(fixBuggy.imagePath, 'buggy.bin');
  assert.equal(fixBuggy.admittedSha256, failFixture.flashedSha256);

  const fixFixed = await admitImage('fixed', 'fixture');
  assert.equal(fixFixed.imagePath, 'fixed.bin');
  assert.equal(fixFixed.admittedSha256, passFixture.flashedSha256);

  const hwBuggy = await admitImage('buggy', 'hardware');
  assert.equal(hwBuggy.admittedSha256, APPROVED_HARDWARE_DIGESTS.buggy);
  assert.ok(hwBuggy.imagePath.endsWith('buggy.bin'));

  const hwFixed = await admitImage('fixed', 'hardware');
  assert.equal(hwFixed.admittedSha256, APPROVED_HARDWARE_DIGESTS.fixed);
  assert.ok(hwFixed.imagePath.endsWith('fixed.bin'));

  await assert.rejects(() => admitImage('other' as never, 'fixture'), /buggy|fixed/i);

  // Changed byte under the same basename must be rejected by hardware admission
  const dir = await mkdtemp(join(tmpdir(), 'bench402-admit-'));
  try {
    const fakeBuggy = join(dir, 'buggy.bin');
    await writeFile(fakeBuggy, Buffer.from('mutated-firmware-bytes'));
    await assert.rejects(
      () => admitImage('buggy', 'hardware', { imagePathOverride: fakeBuggy }),
      /digest|approved|sha256/i,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('build and count schema branches parse P1 producer records and D-P1-009 empty PDU distinguishes FAIL from ADV_NOT_SEEN', () => {
  const admitted = parseBuild(clone(buildEmptyLedFixture));
  assert.equal(admitted.status, 'ADMITTED');
  if (admitted.status !== 'ADMITTED') throw Error('expected ADMITTED');
  assert.equal(admitted.imageSha256, 'efe4178d08c1459e910fd209a5027cbbf82befe15adbaaa81128114d9f05a87a');

  const admittedRepair = parseBuild(clone(buildRepairLedFixture));
  assert.equal(admittedRepair.status, 'ADMITTED');

  const rejected = parseBuild(clone(buildRejectCmakeFixture));
  assert.equal(rejected.status, 'REJECTED');
  if (rejected.status !== 'REJECTED') throw Error('expected REJECTED');
  assert.equal(rejected.reason.code, 'DIFF_POLICY');

  const unavailable = parseBuild({
    version: 1,
    command: 'build',
    base: '8354774b399a10b85958f195bffe9b5774083665',
    diffSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    status: 'UNAVAILABLE',
    reason: { code: 'BUILD_TIMEOUT', detail: 'The lab build timed out; nothing was admitted.' },
  });
  assert.equal(unavailable.status, 'UNAVAILABLE');

  assert.throws(
    () =>
      parseBuild({
        version: 1,
        command: 'build',
        base: '8354774b399a10b85958f195bffe9b5774083665',
        diffSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        status: 'ADMITTED',
        imageSha256: 'e'.repeat(64),
        imagePath: '/tmp/app.bin',
        reason: { code: 'DIFF_POLICY', detail: 'should not have reason' },
      }),
    /Invalid bench v1/,
  );

  const countRec = parseCount(clone(countLedFixture));
  assert.equal(countRec.count, 2);
  assert.equal(countRec.jobs.length, 2);

  // Torn request.json after FLASHED can yield imageSha256: null and outcome: null (build.py count)
  const tornCount = parseCount({
    version: 1,
    command: 'count',
    count: 1,
    since: '2026-12-06T00:00:00Z',
    jobs: [{ jobId: 'p2-m4-torn-01', imageSha256: null, outcome: null }],
  });
  assert.equal(tornCount.jobs[0].imageSha256, null);
  assert.throws(
    () =>
      parseCount({
        version: 1,
        command: 'count',
        count: 1,
        since: '2026-12-06T00:00:00Z',
        jobs: [{ jobId: 'p2-m4-bad-01', imageSha256: 'not-hex', outcome: null }],
      }),
    /Invalid bench v1/,
  );

  // D-P1-009: captured empty primary PDU is valid FAIL / ADV_PAYLOAD_MALFORMED, distinct from ADV_NOT_SEEN
  const emptyPduFail = clone(failFixture) as Record<string, unknown>;
  (emptyPduFail.finding as Record<string, unknown>).code = 'ADV_PAYLOAD_MALFORMED';
  ((emptyPduFail.capture as Record<string, unknown>).primaryPackets as Array<Record<string, unknown>>)[0].payloadHex = '';
  const parsedEmptyPdu = parseRun(emptyPduFail, fixtureIntentBuggy, FIXTURE_PROFILE);
  assert.equal(parsedEmptyPdu.outcome, 'FAIL');
  assert.equal(parsedEmptyPdu.finding.code, 'ADV_PAYLOAD_MALFORMED');

  // Empty payloadHex on non-malformed FAIL (e.g. ADV_NAME_MISSING) must still be rejected
  const emptyPduMissing = clone(failFixture) as Record<string, unknown>;
  ((emptyPduMissing.capture as Record<string, unknown>).primaryPackets as Array<Record<string, unknown>>)[0].payloadHex = '';
  assert.throws(() => parseRun(emptyPduMissing, fixtureIntentBuggy, FIXTURE_PROFILE), /Invalid bench v1/);
});
