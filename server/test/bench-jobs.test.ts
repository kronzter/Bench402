import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { FIXTURE_PROFILE, REPO_ROOT } from '../src/bench-record.ts';
import { createMockRunnerConfig } from '../src/bench-runner.ts';
import { createBenchJobService } from '../src/bench-jobs.ts';
import passFixture from '../../schema/fixtures/bench-pass.json' with { type: 'json' };
import failFixture from '../../schema/fixtures/bench-fail.json' with { type: 'json' };

const SERVER_DIR = resolve(REPO_ROOT, 'server');
const CLI_PATH = resolve(SERVER_DIR, 'src/bench-cli.ts');

function runCli(
  args: string[],
  envExtra: Record<string, string>,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', CLI_PATH, ...args],
      {
        cwd: SERVER_DIR,
        env: { ...process.env, ...envExtra },
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (c: Buffer) => out.push(c));
    child.stderr.on('data', (c: Buffer) => err.push(c));
    child.on('error', reject);
    child.on('close', (code) => {
      resolvePromise({
        code,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
      });
    });
  });
}

async function makePersistentFakeProducer(dir: string) {
  const scriptPath = join(dir, 'persistent-producer.mjs');
  const statePath = join(dir, 'producer-state.json');
  await writeFile(
    statePath,
    JSON.stringify({ executions: 0, jobs: {}, busyRemaining: 0, loseOnceJobs: {} }),
  );
  await writeFile(
    scriptPath,
    `
    import { readFileSync, writeFileSync, existsSync } from 'node:fs';
    import { createHash } from 'node:crypto';
    const statePath = ${JSON.stringify(statePath)};
    const passTpl = ${JSON.stringify(passFixture)};
    const failTpl = ${JSON.stringify(failFixture)};
    const args = process.argv.slice(2);
    const cmd = args[0];

    function load() { return JSON.parse(readFileSync(statePath, 'utf8')); }
    function save(s) { writeFileSync(statePath, JSON.stringify(s, null, 2)); }

    if (cmd === 'health') {
      process.stdout.write(JSON.stringify({
        version: 1, source: 'fixture', command: 'health', status: 'READY', benchId: 'bench402-fixture-01'
      }) + '\\n');
      process.exit(0);
    }

    if (cmd !== 'run') process.exit(2);
    const getArg = (flag) => {
      const i = args.indexOf(flag);
      return i >= 0 ? args[i + 1] : '';
    };
    const jobId = getArg('--job');
    const recipe = getArg('--recipe');
    const image = getArg('--image');
    const expectedName = getArg('--expected-name');

    const state = load();
    if (state.jobs[jobId]) {
      const prior = state.jobs[jobId];
      if (prior.recipe !== recipe || prior.image !== image || prior.expectedName !== expectedName) {
        process.stderr.write('duplicate job id with different request\\n');
        process.exit(2);
      }
      process.stdout.write(JSON.stringify(prior.record) + '\\n');
      process.exit(0);
    }

    if (state.busyRemaining > 0) {
      state.busyRemaining -= 1;
      save(state);
      process.stdout.write(JSON.stringify({
        version: 1, source: 'fixture', command: 'run', jobId, recipe, expectedName,
        outcome: 'BUSY', finding: { code: 'BENCH_BUSY', detail: 'busy' }
      }) + '\\n');
      process.exit(0);
    }

    const delayMs = Number(process.env.FAKE_DELAY_MS ?? '0');
    if (delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }

    state.executions += 1;
    const isBuiltFile = image !== 'buggy.bin' && image !== 'fixed.bin' && existsSync(image);
    const base = image.endsWith('fixed.bin') || isBuiltFile ? structuredClone(passTpl) : structuredClone(failTpl);
    if (isBuiltFile) {
      base.flashedSha256 = createHash('sha256').update(readFileSync(image)).digest('hex');
    }
    base.jobId = jobId;
    base.expectedName = expectedName;
    if (base.outcome === 'PASS' && expectedName !== 'LabSensor') {
      base.outcome = 'FAIL';
      base.finding = { code: 'ADV_NAME_MISMATCH', detail: 'mismatch' };
    }
    state.jobs[jobId] = { recipe, image, expectedName, record: base };
    const loseOnce = Boolean(state.loseOnceJobs[jobId]);
    if (loseOnce) {
      delete state.loseOnceJobs[jobId];
    }
    save(state);

    if (loseOnce) {
      process.stderr.write('simulated lost response after completion\\n');
      process.exit(1);
    }
    process.stdout.write(JSON.stringify(base) + '\\n');
    `,
  );
  return { scriptPath, statePath };
}

test('CLI exercises mock-bench.sh end-to-end: health, buggy FAIL, fixed PASS, status, and identical replay', async () => {
  const storeDir = await mkdtemp(join(tmpdir(), 'bench402-cli-mock-'));
  try {
    const env = { BENCH402_JOB_DIR: storeDir };

    const healthRes = await runCli(['health'], env);
    assert.equal(healthRes.code, 0, healthRes.stderr);
    const healthJson = JSON.parse(healthRes.stdout);
    assert.equal(healthJson.status, 'READY');

    const buggyRes = await runCli(
      ['run', '--job', 'p2-m2-buggy-01', '--image', 'buggy', '--expected-name', 'LabSensor'],
      env,
    );
    assert.equal(buggyRes.code, 0, buggyRes.stderr);
    const buggyJson = JSON.parse(buggyRes.stdout);
    assert.equal(buggyJson.state, 'completed');
    assert.equal(buggyJson.outcome, 'FAIL');
    assert.equal(buggyJson.finding.code, 'ADV_NAME_MISSING');

    const fixedRes = await runCli(
      ['run', '--job', 'p2-m2-fixed-01', '--image', 'fixed', '--expected-name', 'LabSensor'],
      env,
    );
    assert.equal(fixedRes.code, 0, fixedRes.stderr);
    const fixedJson = JSON.parse(fixedRes.stdout);
    assert.equal(fixedJson.state, 'completed');
    assert.equal(fixedJson.outcome, 'PASS');
    assert.equal(fixedJson.finding.code, 'ADV_NAME_MATCH');

    const statusRes = await runCli(['status', '--job', 'p2-m2-fixed-01'], env);
    assert.equal(statusRes.code, 0, statusRes.stderr);
    const statusJson = JSON.parse(statusRes.stdout);
    assert.equal(statusJson.state, 'completed');
    assert.equal(statusJson.record.outcome, 'PASS');

    const replayRes = await runCli(
      ['run', '--job', 'p2-m2-fixed-01', '--image', 'fixed', '--expected-name', 'LabSensor'],
      env,
    );
    assert.equal(replayRes.code, 0, replayRes.stderr);
    const replayJson = JSON.parse(replayRes.stdout);
    assert.equal(replayJson.replayed, true);
    assert.deepEqual(replayJson.record, fixedJson.record);
  } finally {
    await rm(storeDir, { recursive: true, force: true });
  }
});

test('two competing CLI processes serialize dispatch and second process does not execute', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bench402-compete-'));
  try {
    const storeDir = join(dir, 'store');
    const { scriptPath, statePath } = await makePersistentFakeProducer(dir);
    const env = {
      BENCH402_JOB_DIR: storeDir,
      BENCH402_RUNNER_EXE: process.execPath,
      BENCH402_RUNNER_PREFIX: scriptPath,
      FAKE_DELAY_MS: '400',
    };

    const p1 = runCli(['run', '--job', 'p2-m2-c-01', '--image', 'buggy', '--expected-name', 'LabSensor'], env);
    await new Promise((r) => setTimeout(r, 120));
    const p2 = runCli(['run', '--job', 'p2-m2-c-02', '--image', 'fixed', '--expected-name', 'LabSensor'], env);

    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.code, 0, r1.stderr);
    assert.equal(r2.code, 1);
    assert.match(r2.stderr + r2.stdout, /busy|active/i);

    const stateAfter = JSON.parse(await readFile(statePath, 'utf8')) as { executions: number };
    assert.equal(stateAfter.executions, 1);

    // After p1 completes, p2's job can run cleanly
    const r2Retry = await runCli(
      ['run', '--job', 'p2-m2-c-02', '--image', 'fixed', '--expected-name', 'LabSensor'],
      { ...env, FAKE_DELAY_MS: '0' },
    );
    assert.equal(r2Retry.code, 0, r2Retry.stderr);
    const stateFinal = JSON.parse(await readFile(statePath, 'utf8')) as { executions: number };
    assert.equal(stateFinal.executions, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('ID conflict, case-only collision, BUSY then retry, unwritable store, crash recovery, lost response, corrupt completion, and restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bench402-jobs-'));
  try {
    const { scriptPath, statePath } = await makePersistentFakeProducer(dir);
    const runnerCfg = {
      ...createMockRunnerConfig(),
      executable: process.execPath,
      prefixArgs: [scriptPath],
    };

    // 1. Unwritable intent store gives zero subprocess calls
    const blockedParent = join(dir, 'blocked-parent');
    await writeFile(blockedParent, 'not-a-directory');
    const unwritableSvc = createBenchJobService({
      storeDir: join(blockedParent, 'store'),
      runnerConfig: runnerCfg,
    });
    await assert.rejects(
      () => unwritableSvc.run({ jobId: 'p2-m2-unwrite-01', image: 'buggy', expectedName: 'LabSensor' }),
    );
    let pState = JSON.parse(await readFile(statePath, 'utf8')) as { executions: number; busyRemaining: number; loseOnceJobs: Record<string, boolean> };
    assert.equal(pState.executions, 0);

    const storeDir = join(dir, 'jobs-store');
    const svc = createBenchJobService({ storeDir, runnerConfig: runnerCfg });

    // 2. BUSY then retry releases slot and permits same-ID retry
    pState.busyRemaining = 1;
    await writeFile(statePath, JSON.stringify(pState));
    const busyRes = await svc.run({ jobId: 'p2-m2-busy-01', image: 'buggy', expectedName: 'LabSensor' });
    assert.equal(busyRes.state, 'busy');
    const retryRes = await svc.run({ jobId: 'p2-m2-busy-01', image: 'buggy', expectedName: 'LabSensor' });
    assert.equal(retryRes.state, 'completed');
    assert.equal(retryRes.record.outcome, 'FAIL');

    // 3. Completed same-ID replay, ID conflict, case-only collision, and fresh-instance restart
    const freshSvc = createBenchJobService({ storeDir, runnerConfig: runnerCfg });
    const replayed = await freshSvc.run({ jobId: 'p2-m2-busy-01', image: 'buggy', expectedName: 'LabSensor' });
    assert.equal(replayed.state, 'completed');
    assert.equal(replayed.replayed, true);
    pState = JSON.parse(await readFile(statePath, 'utf8'));
    assert.equal(pState.executions, 1);

    await assert.rejects(
      () => freshSvc.run({ jobId: 'p2-m2-busy-01', image: 'fixed', expectedName: 'LabSensor' }),
      /conflict/i,
    );
    await assert.rejects(
      () => freshSvc.run({ jobId: 'P2-M2-BUSY-01', image: 'buggy', expectedName: 'LabSensor' }),
      /conflict|case/i,
    );

    // 4. Lost response after producer completion -> unresolved blocks new ID; reconcile executes once total
    pState.loseOnceJobs['p2-m2-lost-01'] = true;
    await writeFile(statePath, JSON.stringify(pState));
    const lostRes = await svc.run({ jobId: 'p2-m2-lost-01', image: 'fixed', expectedName: 'LabSensor' });
    assert.equal(lostRes.state, 'unresolved');
    const stUnresolved = await svc.status('p2-m2-lost-01');
    assert.equal(stUnresolved.state, 'unresolved');
    assert.equal(stUnresolved.activeDispatcher, false);

    // New ID must be rejected while p2-m2-lost-01 is unresolved
    await assert.rejects(
      () => svc.run({ jobId: 'p2-m2-other-01', image: 'buggy', expectedName: 'LabSensor' }),
      /unresolved/i,
    );

    const reconciled = await svc.reconcile('p2-m2-lost-01');
    assert.equal(reconciled.state, 'completed');
    assert.equal(reconciled.record.outcome, 'PASS');
    pState = JSON.parse(await readFile(statePath, 'utf8'));
    assert.equal(pState.executions, 2); // 1 for busy-01 retry + 1 total for lost-01!

    // 5. Crash after intent creation with dead-PID dispatch.lock
    const crashStore = join(dir, 'crash-store');
    const crashSvc = createBenchJobService({ storeDir: crashStore, runnerConfig: runnerCfg });
    const { mkdir } = await import('node:fs/promises');
    await mkdir(join(crashStore, 'jobs'), { recursive: true });
    await writeFile(
      join(crashStore, 'dispatch.lock'),
      JSON.stringify({ pid: 9999999, jobId: 'p2-m2-crash-01', acquiredAt: '2026-01-01T00:00:00Z' }),
    );
    await writeFile(
      join(crashStore, 'jobs', 'p2-m2-crash-01.intent.json'),
      JSON.stringify({
        version: 1,
        intent: {
          jobId: 'p2-m2-crash-01',
          recipe: 'ble.adv',
          expectedName: 'LabSensor',
          image: 'fixed',
          imagePath: 'fixed.bin',
          admittedSha256: passFixture.flashedSha256,
          expectedSource: FIXTURE_PROFILE.source,
          benchId: FIXTURE_PROFILE.benchId,
        },
        createdAt: '2026-01-01T00:00:00Z',
      }),
    );
    const crashStatus = await crashSvc.status('p2-m2-crash-01');
    assert.equal(crashStatus.state, 'unresolved');
    assert.equal(crashStatus.activeDispatcher, false);

    await assert.rejects(
      () => crashSvc.run({ jobId: 'p2-m2-after-crash-02', image: 'buggy', expectedName: 'LabSensor' }),
      /unresolved/i,
    );
    const crashReconcile = await crashSvc.reconcile('p2-m2-crash-01');
    assert.equal(crashReconcile.state, 'completed');
    assert.equal(crashReconcile.record.outcome, 'PASS');

    // 6. Corrupt completion fails closed on read, replay, and new job
    await writeFile(join(crashStore, 'jobs', 'p2-m2-crash-01.complete.json'), '{"corrupt":true');
    await assert.rejects(() => crashSvc.status('p2-m2-crash-01'), /corrupt/i);
    await assert.rejects(
      () => crashSvc.run({ jobId: 'p2-m2-crash-01', image: 'fixed', expectedName: 'LabSensor' }),
      /corrupt/i,
    );
    await assert.rejects(
      () => crashSvc.run({ jobId: 'p2-m2-new-01', image: 'buggy', expectedName: 'LabSensor' }),
      /corrupt|unresolved/i,
    );

    // 7. Reconcile hitting BUSY, failed (ENOENT), or rejected (exit 2) must preserve unresolved intent
    await writeFile(
      join(storeDir, 'jobs', 'p2-m2-rec-preserve-01.intent.json'),
      JSON.stringify({
        version: 1,
        intent: {
          jobId: 'p2-m2-rec-preserve-01',
          recipe: 'ble.adv',
          expectedName: 'LabSensor',
          image: 'fixed',
          imagePath: 'fixed.bin',
          admittedSha256: passFixture.flashedSha256,
          expectedSource: FIXTURE_PROFILE.source,
          benchId: FIXTURE_PROFILE.benchId,
        },
        createdAt: '2026-01-01T00:00:00Z',
      }),
    );

    pState = JSON.parse(await readFile(statePath, 'utf8'));
    pState.busyRemaining = 1;
    await writeFile(statePath, JSON.stringify(pState));
    const recBusy = await svc.reconcile('p2-m2-rec-preserve-01');
    assert.equal(recBusy.state, 'busy');
    assert.equal((await svc.status('p2-m2-rec-preserve-01')).state, 'unresolved');
    await assert.rejects(
      () => svc.run({ jobId: 'p2-m2-blocked-after-busy-01', image: 'buggy', expectedName: 'LabSensor' }),
      /unresolved/i,
    );

    const missingExeSvc = createBenchJobService({
      storeDir,
      runnerConfig: { ...runnerCfg, executable: join(dir, 'missing-runner'), prefixArgs: [] },
    });
    const recFailed = await missingExeSvc.reconcile('p2-m2-rec-preserve-01');
    assert.equal(recFailed.state, 'failed');
    assert.equal((await svc.status('p2-m2-rec-preserve-01')).state, 'unresolved');

    const rejectScript = join(dir, 'reject-runner.mjs');
    await writeFile(rejectScript, 'process.stderr.write("exit 2 reject\\n"); process.exit(2);\n');
    const rejectSvc = createBenchJobService({
      storeDir,
      runnerConfig: { ...runnerCfg, executable: process.execPath, prefixArgs: [rejectScript] },
    });
    const recRejected = await rejectSvc.reconcile('p2-m2-rec-preserve-01');
    assert.equal(recRejected.state, 'rejected');
    assert.equal((await svc.status('p2-m2-rec-preserve-01')).state, 'unresolved');

    const recRecovered = await svc.reconcile('p2-m2-rec-preserve-01');
    assert.equal(recRecovered.state, 'completed');
    assert.equal(recRecovered.record.outcome, 'PASS');

    // 8. Stale dead-PID dispatch.lock after completion and before intent creation can be cleared by reconcile
    const staleDoneStore = join(dir, 'stale-done-store');
    const staleDoneSvc = createBenchJobService({ storeDir: staleDoneStore, runnerConfig: runnerCfg });
    const doneFirst = await staleDoneSvc.run({
      jobId: 'p2-m2-stale-done-01',
      image: 'buggy',
      expectedName: 'LabSensor',
    });
    assert.equal(doneFirst.state, 'completed');
    await writeFile(
      join(staleDoneStore, 'dispatch.lock'),
      JSON.stringify({ pid: 9999999, jobId: 'p2-m2-stale-done-01', acquiredAt: '2026-01-01T00:00:00Z' }),
    );
    await assert.rejects(
      () =>
        staleDoneSvc.run({
          jobId: 'p2-m2-after-stale-done-01',
          image: 'fixed',
          expectedName: 'LabSensor',
        }),
      /unresolved|stale/i,
    );
    const clearedDone = await staleDoneSvc.reconcile('p2-m2-stale-done-01');
    assert.equal(clearedDone.state, 'completed');
    assert.equal(clearedDone.replayed, true);
    const unblockedAfterDone = await staleDoneSvc.run({
      jobId: 'p2-m2-after-stale-done-01',
      image: 'fixed',
      expectedName: 'LabSensor',
    });
    assert.equal(unblockedAfterDone.state, 'completed');

    const stalePreStore = join(dir, 'stale-pre-store');
    const stalePreSvc = createBenchJobService({ storeDir: stalePreStore, runnerConfig: runnerCfg });
    await mkdir(join(stalePreStore, 'jobs'), { recursive: true });
    await writeFile(
      join(stalePreStore, 'dispatch.lock'),
      JSON.stringify({ pid: 9999999, jobId: 'p2-m2-stale-pre-01', acquiredAt: '2026-01-01T00:00:00Z' }),
    );
    const clearedPre = await stalePreSvc.reconcile('p2-m2-stale-pre-01');
    assert.equal(clearedPre.state, 'failed');
    const unblockedAfterPre = await stalePreSvc.run({
      jobId: 'p2-m2-after-stale-pre-01',
      image: 'buggy',
      expectedName: 'LabSensor',
    });
    assert.equal(unblockedAfterPre.state, 'completed');

    // 9. Zero-delay simultaneous run() calls serialize via lock without throwing "Unresolved job"
    const raceStore = join(dir, 'race-store');
    const slowRaceSvc = createBenchJobService({
      storeDir: raceStore,
      runnerConfig: { ...runnerCfg, extraEnv: { FAKE_DELAY_MS: '250' } },
    });
    const [raceA, raceB] = await Promise.all([
      slowRaceSvc.run({ jobId: 'p2-m2-race-01', image: 'buggy', expectedName: 'LabSensor' }),
      slowRaceSvc.run({ jobId: 'p2-m2-race-02', image: 'fixed', expectedName: 'LabSensor' }),
    ]);
    const states = [raceA.state, raceB.state].sort();
    assert.deepEqual(states, ['busy', 'completed']);

    // 10. Controlled built image admission binds base, diffSha256, buildId, and verifies exact file bytes before dispatch
    const builtStore = join(dir, 'built-store');
    const builtBin = join(dir, 'built-app.bin');
    const builtBytes = Buffer.from('esp32s3-built-app-binary-v1');
    await writeFile(builtBin, builtBytes);
    const { createHash } = await import('node:crypto');
    const builtSha = createHash('sha256').update(builtBytes).digest('hex');
    const builtSvc = createBenchJobService({ storeDir: builtStore, runnerConfig: runnerCfg });

    const builtMeta = {
      buildId: 'build-8354774b399a-e3b0c44298fc1c14',
      base: '8354774b399a10b85958f195bffe9b5774083665',
      diffSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    };

    const builtDone = await builtSvc.run({
      jobId: 'p2-m4-built-01',
      image: 'built',
      expectedName: 'LabSensor',
      built: {
        ...builtMeta,
        imagePath: builtBin,
        admittedSha256: builtSha,
      },
    });
    assert.equal(builtDone.state, 'completed');
    assert.equal(builtDone.record.outcome, 'PASS');
    assert.equal(builtDone.record.flashedSha256, builtSha);
    assert.deepEqual(builtDone.intent.build, builtMeta);

    // Tampered file on disk must refuse before dispatch
    await writeFile(builtBin, Buffer.from('tampered-bytes'));
    await assert.rejects(
      () =>
        builtSvc.run({
          jobId: 'p2-m4-built-tamper-01',
          image: 'built',
          expectedName: 'LabSensor',
          built: {
            ...builtMeta,
            imagePath: builtBin,
            admittedSha256: builtSha,
          },
        }),
      /sha-256|digest|mismatch/i,
    );

    // Missing file on disk must refuse before dispatch
    await unlink(builtBin);
    await assert.rejects(
      () =>
        builtSvc.run({
          jobId: 'p2-m4-built-missing-01',
          image: 'built',
          expectedName: 'LabSensor',
          built: {
            ...builtMeta,
            imagePath: builtBin,
            admittedSha256: builtSha,
          },
        }),
      /enoent|missing|no such file/i,
    );
  } finally {
    // Restore permissions if any
    await chmod(dir, 0o755).catch(() => {});
    await rm(dir, { recursive: true, force: true });
  }
});
