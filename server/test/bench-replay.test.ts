import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  REPO_ROOT,
  admitImage,
  createIntent,
  loadHardwareProfile,
  type BenchIntent,
  type ImageSelection,
} from '../src/bench-record.ts';
import { decodeHealthResult, decodeRunResult } from '../src/bench-runner.ts';

const P1_M2_DIR = resolve(REPO_ROOT, 'evidence/p1/2');
const APPROVED_PATH = resolve(REPO_ROOT, 'firmware/runner/approved.json');

async function readText(relPath: string): Promise<string> {
  return readFile(resolve(P1_M2_DIR, relPath), 'utf8');
}

async function intentFromJobRequest(jobDirName: string): Promise<BenchIntent> {
  const hwProfile = await loadHardwareProfile();
  const req = JSON.parse(await readText(`jobs/${jobDirName}/request.json`)) as {
    jobId: string;
    recipe: string;
    imageSha256: string;
    expectedName: string;
  };
  assert.equal(req.recipe, 'ble.adv');

  const approved = JSON.parse(await readFile(APPROVED_PATH, 'utf8')) as Record<
    string,
    { label: string; file: string }
  >;
  assert.ok(approved[req.imageSha256], `digest ${req.imageSha256} must exist in approved.json`);

  const buggyAdmitted = await admitImage('buggy', 'hardware');
  const fixedAdmitted = await admitImage('fixed', 'hardware');

  let image: ImageSelection;
  let admitted;
  if (req.imageSha256 === buggyAdmitted.admittedSha256) {
    image = 'buggy';
    admitted = buggyAdmitted;
  } else if (req.imageSha256 === fixedAdmitted.admittedSha256) {
    image = 'fixed';
    admitted = fixedAdmitted;
  } else {
    throw Error(`Unexpected manifest digest ${req.imageSha256} in ${jobDirName}`);
  }

  return createIntent({
    jobId: req.jobId,
    expectedName: req.expectedName,
    image,
    source: 'hardware',
    profile: hwProfile,
    admittedSha256: admitted.admittedSha256,
    imagePath: admitted.imagePath,
  });
}

test('replays P1 health records (READY, BUSY, UNAVAILABLE) through Task 2 decoder and Task 1 parser', async () => {
  const hwProfile = await loadHardwareProfile();

  for (const [outFile, errFile, expectedStatus] of [
    ['cli/01-health.out', 'cli/01-health.err', 'READY'],
    ['cli/08-busy-health.out', 'cli/08-busy-health.err', 'BUSY'],
    ['cli/10-health-b-out.out', 'cli/10-health-b-out.err', 'UNAVAILABLE'],
  ] as const) {
    const out = await readText(outFile);
    const err = await readText(errFile);
    const decoded = decodeHealthResult(
      {
        exitCode: 0,
        signal: null,
        timedOut: false,
        stdoutOverflowed: false,
        stderrOverflowed: false,
        stdout: out,
        stderr: err,
      },
      hwProfile,
    );
    assert.equal(decoded.kind, 'ok');
    assert.equal(decoded.status, expectedStatus);
    assert.equal(decoded.record.source, 'hardware');
    assert.equal(decoded.record.benchId, hwProfile.benchId);
  }
});

test('replays P1 final hardware pair p1-m2-buggy-03 and p1-m2-fixed-03', async () => {
  const hwProfile = await loadHardwareProfile();
  const buggyIntent = await intentFromJobRequest('p1-m2-buggy-03');
  const fixedIntent = await intentFromJobRequest('p1-m2-fixed-03');

  const buggyDecoded = decodeRunResult(
    {
      exitCode: 0,
      signal: null,
      timedOut: false,
      stdoutOverflowed: false,
      stderrOverflowed: false,
      stdout: await readText('cli/19-run-buggy-final.out'),
      stderr: await readText('cli/19-run-buggy-final.err'),
    },
    buggyIntent,
    hwProfile,
  );
  const fixedDecoded = decodeRunResult(
    {
      exitCode: 0,
      signal: null,
      timedOut: false,
      stdoutOverflowed: false,
      stderrOverflowed: false,
      stdout: await readText('cli/19-run-fixed-final.out'),
      stderr: await readText('cli/19-run-fixed-final.err'),
    },
    fixedIntent,
    hwProfile,
  );

  assert.equal(buggyDecoded.kind, 'measured');
  assert.equal(fixedDecoded.kind, 'measured');

  const b = buggyDecoded.record;
  const f = fixedDecoded.record;

  assert.equal(b.source, 'hardware');
  assert.equal(f.source, 'hardware');
  assert.equal(b.outcome, 'FAIL');
  assert.equal(b.finding.code, 'ADV_NAME_MISSING');
  assert.equal(f.outcome, 'PASS');
  assert.equal(f.finding.code, 'ADV_NAME_MATCH');

  assert.notEqual(b.jobId, f.jobId);
  assert.notEqual(b.flashedSha256, f.flashedSha256);
  assert.deepEqual(b.boards, f.boards);
  assert.equal(b.boards.dutAddress, hwProfile.dutAddress);
  assert.equal(b.expectedName, 'LabSensor');
  assert.equal(f.expectedName, 'LabSensor');
  assert.equal(b.recipe, 'ble.adv');
  assert.equal(f.recipe, 'ble.adv');
  assert.equal(b.capture.durationMs, 5000);
  assert.equal(f.capture.durationMs, 5000);
  assert.equal(b.capture.primaryPackets.length, 43);
  assert.equal(f.capture.primaryPackets.length, 45);
});

test('replays P1 BUSY, duplicate-same, duplicate-different rejection, B absent, B pulled mid-capture, and crashed-job replay', async () => {
  const hwProfile = await loadHardwareProfile();

  // 07-busy-run.out (BUSY does not claim a job directory)
  const buggyAdmitted = await admitImage('buggy', 'hardware');
  const busyIntent = createIntent({
    jobId: 'p1-m2-busy-second-01',
    expectedName: 'LabSensor',
    image: 'buggy',
    source: 'hardware',
    profile: hwProfile,
    admittedSha256: buggyAdmitted.admittedSha256,
    imagePath: buggyAdmitted.imagePath,
  });
  const busyDecoded = decodeRunResult(
    {
      exitCode: 0,
      signal: null,
      timedOut: false,
      stdoutOverflowed: false,
      stderrOverflowed: false,
      stdout: await readText('cli/07-busy-run.out'),
      stderr: await readText('cli/07-busy-run.err'),
    },
    busyIntent,
    hwProfile,
  );
  assert.equal(busyDecoded.kind, 'busy');
  assert.equal(busyDecoded.record.source, 'hardware');
  assert.equal(busyDecoded.record.finding.code, 'BENCH_BUSY');

  // 04-dup-same and 05-dup-different against p1-m2-buggy-01
  const buggy01Intent = await intentFromJobRequest('p1-m2-buggy-01');
  const origOut = await readText('cli/02-run-buggy.out');
  const dupSameOut = await readText('cli/04-dup-same.out');
  assert.equal(dupSameOut, origOut);
  const dupSameDecoded = decodeRunResult(
    {
      exitCode: 0,
      signal: null,
      timedOut: false,
      stdoutOverflowed: false,
      stderrOverflowed: false,
      stdout: dupSameOut,
      stderr: await readText('cli/04-dup-same.err'),
    },
    buggy01Intent,
    hwProfile,
  );
  assert.equal(dupSameDecoded.kind, 'measured');
  assert.equal(dupSameDecoded.record.outcome, 'FAIL');

  const fixedAdmitted = await admitImage('fixed', 'hardware');
  const dupDiffIntent = createIntent({
    jobId: 'p1-m2-buggy-01',
    expectedName: 'LabSensor',
    image: 'fixed',
    source: 'hardware',
    profile: hwProfile,
    admittedSha256: fixedAdmitted.admittedSha256,
    imagePath: fixedAdmitted.imagePath,
  });
  const dupDiffDecoded = decodeRunResult(
    {
      exitCode: 2,
      signal: null,
      timedOut: false,
      stdoutOverflowed: false,
      stderrOverflowed: false,
      stdout: await readText('cli/05-dup-different.out'),
      stderr: await readText('cli/05-dup-different.err'),
    },
    dupDiffIntent,
    hwProfile,
  );
  assert.equal(dupDiffDecoded.kind, 'rejected');
  assert.match(dupDiffDecoded.diagnostic, /different request/);

  // B absent before run (sparse SCANNER_UNAVAILABLE)
  const bOutIntent = await intentFromJobRequest('p1-m2-b-out-01');
  const bOutDecoded = decodeRunResult(
    {
      exitCode: 0,
      signal: null,
      timedOut: false,
      stdoutOverflowed: false,
      stderrOverflowed: false,
      stdout: await readText('cli/11-run-b-out.out'),
      stderr: await readText('cli/11-run-b-out.err'),
    },
    bOutIntent,
    hwProfile,
  );
  assert.equal(bOutDecoded.kind, 'infra_error');
  assert.equal(bOutDecoded.record.source, 'hardware');
  assert.equal(bOutDecoded.record.finding.code, 'SCANNER_UNAVAILABLE');
  assert.equal(bOutDecoded.record.control?.goldenBeaconSeen, false);
  assert.equal(bOutDecoded.record.boards?.benchId, hwProfile.benchId);
  assert.equal(bOutDecoded.record.capture, undefined);

  // B pulled mid-capture (CAPTURE_INTERRUPTED with UART excerpt)
  const bPulledIntent = await intentFromJobRequest('p1-m2-b-pulled-02');
  const bPulledDecoded = decodeRunResult(
    {
      exitCode: 0,
      signal: null,
      timedOut: false,
      stdoutOverflowed: false,
      stderrOverflowed: false,
      stdout: await readText('cli/14-run-b-pulled-mid-capture.out'),
      stderr: '',
    },
    bPulledIntent,
    hwProfile,
  );
  assert.equal(bPulledDecoded.kind, 'infra_error');
  assert.equal(bPulledDecoded.record.source, 'hardware');
  assert.equal(bPulledDecoded.record.finding.code, 'CAPTURE_INTERRUPTED');
  assert.equal(bPulledDecoded.record.control?.goldenBeaconSeen, true);
  assert.match(bPulledDecoded.record.uart?.excerpt ?? '', /advertising started/);

  // Crashed-job replay (20-run-crashed-replay)
  const crashedIntent = await intentFromJobRequest('p1-m2-crashed-01');
  const crashedDecoded = decodeRunResult(
    {
      exitCode: 0,
      signal: null,
      timedOut: false,
      stdoutOverflowed: false,
      stderrOverflowed: false,
      stdout: await readText('cli/20-run-crashed-replay.out'),
      stderr: await readText('cli/20-run-crashed-replay.err'),
    },
    crashedIntent,
    hwProfile,
  );
  assert.equal(crashedDecoded.kind, 'infra_error');
  assert.equal(crashedDecoded.record.source, 'hardware');
  assert.equal(crashedDecoded.record.finding.code, 'CAPTURE_INTERRUPTED');
  assert.match(crashedDecoded.record.finding.detail, /not flashed again/);
});

test('synthetic RESTORE_FAILED with capture fixture preserves capture and diagnostics', async () => {
  const hwProfile = await loadHardwareProfile();
  const buggyAdmitted = await admitImage('buggy', 'hardware');
  const intent = createIntent({
    jobId: 'p2-m2-synthetic-restore-failed-01',
    expectedName: 'LabSensor',
    image: 'buggy',
    source: 'hardware',
    profile: hwProfile,
    admittedSha256: buggyAdmitted.admittedSha256,
    imagePath: buggyAdmitted.imagePath,
  });

  const syntheticRestoreFailed = {
    version: 1,
    source: 'hardware',
    command: 'run',
    jobId: intent.jobId,
    recipe: 'ble.adv',
    expectedName: 'LabSensor',
    outcome: 'INFRA_ERROR',
    flashedSha256: buggyAdmitted.admittedSha256,
    boards: {
      benchId: hwProfile.benchId,
      dutSerialId: hwProfile.dutSerialId,
      instrumentSerialId: hwProfile.instrumentSerialId,
      dutAddress: hwProfile.dutAddress,
    },
    control: { goldenBeaconSeen: true },
    capture: {
      startedAt: '2026-12-05T13:00:00.000Z',
      durationMs: 5000,
      primaryPackets: [
        { offsetMs: 150, advertiser: hwProfile.dutAddress, payloadHex: '020106' },
      ],
    },
    uart: { excerpt: 'bench402 demo addr=94:A9:90:1C:80:52 name=LabSensor\nadvertising started' },
    finding: {
      code: 'RESTORE_FAILED',
      detail: 'B did not see the golden beacon after restoring A',
    },
  };

  const decoded = decodeRunResult(
    {
      exitCode: 0,
      signal: null,
      timedOut: false,
      stdoutOverflowed: false,
      stderrOverflowed: false,
      stdout: JSON.stringify(syntheticRestoreFailed) + '\n',
      stderr: '',
    },
    intent,
    hwProfile,
  );
  assert.equal(decoded.kind, 'infra_error');
  assert.equal(decoded.record.finding.code, 'RESTORE_FAILED');
  assert.equal(decoded.record.flashedSha256, buggyAdmitted.admittedSha256);
  assert.equal(decoded.record.capture?.primaryPackets.length, 1);
  assert.match(decoded.record.uart?.excerpt ?? '', /advertising started/);
});
