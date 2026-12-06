import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  FIXTURE_PROFILE,
  REPO_ROOT,
  admitImage,
  createIntent,
} from '../src/bench-record.ts';
import {
  DEFAULT_HEALTH_TIMEOUT_MS,
  DEFAULT_RUN_TIMEOUT_MS,
  DEFAULT_MAX_STDOUT_BYTES,
  DEFAULT_MAX_STDERR_BYTES,
  createMockRunnerConfig,
  createHardwareRunnerConfig,
  buildChildEnv,
  createBenchRunner,
  type RunnerConfig,
} from '../src/bench-runner.ts';
import passFixture from '../../schema/fixtures/bench-pass.json' with { type: 'json' };
import failFixture from '../../schema/fixtures/bench-fail.json' with { type: 'json' };

test('default resource limits match the plan contract', () => {
  assert.equal(DEFAULT_HEALTH_TIMEOUT_MS, 10_000);
  assert.equal(DEFAULT_RUN_TIMEOUT_MS, 120_000);
  assert.equal(DEFAULT_MAX_STDOUT_BYTES, 1024 * 1024);
  assert.equal(DEFAULT_MAX_STDERR_BYTES, 64 * 1024);
});

test('createMockRunnerConfig wraps .sh via bash on win32 and executes directly on POSIX', () => {
  const winCfg = createMockRunnerConfig({ platform: 'win32' });
  assert.equal(winCfg.executable, 'bash');
  assert.deepEqual(winCfg.prefixArgs, [resolve(REPO_ROOT, 'scripts/mock-bench.sh')]);

  const posixCfg = createMockRunnerConfig({ platform: 'linux' });
  assert.equal(posixCfg.executable, resolve(REPO_ROOT, 'scripts/mock-bench.sh'));
  assert.deepEqual(posixCfg.prefixArgs, []);
});

test('actual mock-bench.sh handles READY, buggy FAIL, fixed PASS, and fixed name-mismatch FAIL', async () => {
  const runner = createBenchRunner(createMockRunnerConfig());

  const h = await runner.health();
  assert.equal(h.kind, 'ok');
  assert.equal(h.status, 'READY');
  assert.equal(h.record.benchId, 'bench402-fixture-01');

  const buggyIntent = createIntent({
    jobId: 'p2-m2-mock-buggy-01',
    expectedName: 'LabSensor',
    image: 'buggy',
    source: 'fixture',
    profile: FIXTURE_PROFILE,
  });
  const buggyOut = await runner.run(buggyIntent);
  assert.equal(buggyOut.kind, 'measured');
  assert.equal(buggyOut.record.outcome, 'FAIL');
  assert.equal(buggyOut.record.finding.code, 'ADV_NAME_MISSING');
  assert.equal(buggyOut.record.jobId, buggyIntent.jobId);

  const fixedIntent = createIntent({
    jobId: 'p2-m2-mock-fixed-01',
    expectedName: 'LabSensor',
    image: 'fixed',
    source: 'fixture',
    profile: FIXTURE_PROFILE,
  });
  const fixedOut = await runner.run(fixedIntent);
  assert.equal(fixedOut.kind, 'measured');
  assert.equal(fixedOut.record.outcome, 'PASS');
  assert.equal(fixedOut.record.finding.code, 'ADV_NAME_MATCH');

  const mismatchIntent = createIntent({
    jobId: 'p2-m2-mock-mismatch-01',
    expectedName: 'OtherName',
    image: 'fixed',
    source: 'fixture',
    profile: FIXTURE_PROFILE,
  });
  const mismatchOut = await runner.run(mismatchIntent);
  assert.equal(mismatchOut.kind, 'measured');
  assert.equal(mismatchOut.record.outcome, 'FAIL');
  assert.equal(mismatchOut.record.finding.code, 'ADV_NAME_MISMATCH');
});

test('hardware runner config builds exact argv, preserves spaces/metacharacters without shell, and excludes secrets from env', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bench402-runner-'));
  try {
    const recorderScript = join(dir, 'record-argv.mjs');
    const capturedFile = join(dir, 'captured.json');
    await writeFile(
      recorderScript,
      `
      import { writeFileSync } from 'node:fs';
      const args = process.argv.slice(1);
      writeFileSync(${JSON.stringify(capturedFile)}, JSON.stringify({ args, env: process.env }));
      const pass = ${JSON.stringify(passFixture)};
      pass.source = 'hardware';
      pass.jobId = args[args.indexOf('--job') + 1];
      pass.expectedName = args[args.indexOf('--expected-name') + 1];
      pass.flashedSha256 = ${JSON.stringify((await admitImage('fixed', 'hardware')).admittedSha256)};
      pass.boards = {
        benchId: 'bench402-01',
        dutSerialId: '48A03DE15D6DEF1196E7CEA7C169B110',
        instrumentSerialId: '1E368FA51D6DEF11A650CDA7C169B110',
        dutAddress: '94:A9:90:1C:80:52',
      };
      pass.capture.primaryPackets[0].advertiser = '94:A9:90:1C:80:52';
      process.stdout.write(JSON.stringify(pass) + '\\n');
      `,
    );

    const hwCfg = createHardwareRunnerConfig({
      pythonExecutable: process.execPath,
      benchPyPath: recorderScript,
      benchStateDir: join(dir, 'bench-state'),
    });
    assert.deepEqual(hwCfg.prefixArgs, [resolve(recorderScript)]);

    const admitted = await admitImage('fixed', 'hardware');
    const dangerousName = 'Lab Sensor; echo PWNED && $(id) `uname`';
    const intent = createIntent({
      jobId: 'p2-m2-argv-check-01',
      expectedName: dangerousName,
      image: 'fixed',
      source: 'hardware',
      profile: hwCfg.profile,
      admittedSha256: admitted.admittedSha256,
      imagePath: admitted.imagePath,
    });

    const dirtyParentEnv = {
      ...process.env,
      SEPOLIA_SIGNER_FILE: '/secret/sepolia.key',
      TACHI_SIGNER_FILE: '/secret/tachi.key',
      SEPOLIA_RPC_URL: 'https://rpc.example/SECRET_KEY',
      TACHI_RPC_URL: 'https://tachi.example/SECRET',
      TACHI_EXPECTED_SENDER: '0x1234',
      PRIVATE_KEY: '0xdeadbeef',
      WALLET_MNEMONIC: 'abandon abandon',
    };
    const childEnv = buildChildEnv(dirtyParentEnv, hwCfg.extraEnv);
    for (const forbidden of [
      'SEPOLIA_SIGNER_FILE',
      'TACHI_SIGNER_FILE',
      'SEPOLIA_RPC_URL',
      'TACHI_RPC_URL',
      'TACHI_EXPECTED_SENDER',
      'PRIVATE_KEY',
      'WALLET_MNEMONIC',
    ]) {
      assert.equal(childEnv[forbidden], undefined, `child env must exclude ${forbidden}`);
    }
    assert.equal(childEnv.BENCH402_STATE, join(dir, 'bench-state'));

    const winEnv = buildChildEnv({
      PROCESSOR_ARCHITECTURE: 'AMD64',
      PROCESSOR_ARCHITEW6432: 'AMD64',
      OS: 'Windows_NT',
      ProgramFiles: 'C:\\Program Files',
      'ProgramFiles(x86)': 'C:\\Program Files (x86)',
      ProgramData: 'C:\\ProgramData',
      SystemDrive: 'C:',
      HOMEDRIVE: 'C:',
      HOMEPATH: '\\Users\\harsh',
      IDF_TOOLS_PATH: 'C:\\Espressif',
      IDF_PYTHON_ENV_PATH: 'C:\\Users\\harsh\\.espressif\\python_env\\idf5.5_py3.11_env',
      PYTHONUTF8: '1',
      BENCH402_BUILD_AUTH_TOKEN: 'secret-token',
    });
    assert.equal(winEnv.PROCESSOR_ARCHITECTURE, 'AMD64');
    assert.equal(winEnv.OS, 'Windows_NT');
    assert.equal(winEnv.ProgramFiles, 'C:\\Program Files');
    assert.equal(winEnv.IDF_TOOLS_PATH, 'C:\\Espressif');
    assert.equal(winEnv.BENCH402_BUILD_AUTH_TOKEN, undefined);

    const runner = createBenchRunner(hwCfg, { baseEnv: dirtyParentEnv });
    const result = await runner.run(intent);
    assert.equal(result.kind, 'measured');
    assert.equal(result.record.expectedName, dangerousName);

    const { readFile } = await import('node:fs/promises');
    const captured = JSON.parse(await readFile(capturedFile, 'utf8')) as {
      args: string[];
      env: Record<string, string>;
    };
    assert.deepEqual(captured.args, [
      resolve(recorderScript),
      'run',
      '--job',
      'p2-m2-argv-check-01',
      '--recipe',
      'ble.adv',
      '--image',
      admitted.imagePath,
      '--expected-name',
      dangerousName,
    ]);
    assert.equal(captured.env.SEPOLIA_SIGNER_FILE, undefined);
    assert.equal(captured.env.TACHI_SIGNER_FILE, undefined);
    assert.equal(captured.env.SEPOLIA_RPC_URL, undefined);
    assert.equal(captured.env.PRIVATE_KEY, undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('controlled child covers INFRA_ERROR, BUSY, exit 2 rejection, exit 1, signal, missing exe, timeout, overflow, malformed, partial, trailing, and mismatch', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bench402-child-'));
  try {
    const script = join(dir, 'fake-runner.mjs');
    await writeFile(
      script,
      `
      function main() {
      const mode = process.env.FAKE_MODE;
      const failJson = ${JSON.stringify(failFixture)};
      if (mode === 'infra') {
        process.stdout.write(JSON.stringify({
          version: 1,
          source: 'fixture',
          command: 'run',
          jobId: 'p2-m2-ctl-01',
          recipe: 'ble.adv',
          expectedName: 'LabSensor',
          outcome: 'INFRA_ERROR',
          finding: { code: 'SCANNER_UNAVAILABLE', detail: 'B missing' },
        }) + '\\n');
        process.exit(0);
      }
      if (mode === 'busy') {
        process.stdout.write(JSON.stringify({
          version: 1,
          source: 'fixture',
          command: 'run',
          jobId: 'p2-m2-ctl-01',
          recipe: 'ble.adv',
          expectedName: 'LabSensor',
          outcome: 'BUSY',
          finding: { code: 'BENCH_BUSY', detail: 'busy' },
        }) + '\\n');
        process.exit(0);
      }
      if (mode === 'reject2') {
        process.stderr.write('rejected: sha256 mismatch\\n');
        process.exit(2);
      }
      if (mode === 'reject2_contradictory') {
        process.stdout.write('{"unexpected":true}\\n');
        process.stderr.write('bad args\\n');
        process.exit(2);
      }
      if (mode === 'exit1') {
        process.stderr.write('Traceback: boom\\n');
        process.exit(1);
      }
      if (mode === 'signal') {
        process.kill(process.pid, 'SIGTERM');
      }
      if (mode === 'timeout') {
        setTimeout(() => { process.exit(0); }, 5000);
        return;
      }
      if (mode === 'stdout_overflow') {
        process.stdout.write('x'.repeat(2048));
        setTimeout(() => process.exit(0), 500);
        return;
      }
      if (mode === 'stderr_overflow') {
        process.stderr.write('e'.repeat(2048));
        process.exit(2);
      }
      if (mode === 'malformed') {
        process.stdout.write('not json at all\\n');
        process.exit(0);
      }
      if (mode === 'partial') {
        process.stdout.write('{"version":1,"source":"fixture"');
        process.exit(0);
      }
      if (mode === 'trailing') {
        const one = JSON.stringify({ ...failJson, jobId: 'p2-m2-ctl-01' });
        process.stdout.write(one + '\\n' + one + '\\n');
        process.exit(0);
      }
      if (mode === 'mismatch') {
        process.stdout.write(JSON.stringify({ ...failJson, jobId: 'wrong-id' }) + '\\n');
        process.exit(0);
      }
      if (mode === 'empty_exit0') {
        process.exit(0);
      }
      if (mode === 'health_busy') {
        process.stdout.write(JSON.stringify({ version: 1, source: 'fixture', command: 'health', status: 'BUSY', benchId: 'bench402-fixture-01' }) + '\\n');
        process.exit(0);
      }
      if (mode === 'health_unavailable') {
        process.stdout.write(JSON.stringify({ version: 1, source: 'fixture', command: 'health', status: 'UNAVAILABLE', benchId: 'bench402-fixture-01' }) + '\\n');
        process.exit(0);
      }
      }
      main();
      `,
    );

    const baseCfg: RunnerConfig = {
      executable: process.execPath,
      prefixArgs: [script],
      cwd: REPO_ROOT,
      profile: FIXTURE_PROFILE,
      healthTimeoutMs: 250,
      runTimeoutMs: 250,
      maxStdoutBytes: 1024,
      maxStderrBytes: 512,
    };

    const intent = createIntent({
      jobId: 'p2-m2-ctl-01',
      expectedName: 'LabSensor',
      image: 'buggy',
      source: 'fixture',
      profile: FIXTURE_PROFILE,
    });

    const runMode = async (mode: string) => {
      const r = createBenchRunner({ ...baseCfg, extraEnv: { FAKE_MODE: mode } });
      return r.run(intent);
    };

    const infra = await runMode('infra');
    assert.equal(infra.kind, 'infra_error', infra.kind === 'uncertain' ? `${infra.reason} :: ${infra.stderr}` : '');
    assert.equal(infra.record.finding.code, 'SCANNER_UNAVAILABLE');

    const busy = await runMode('busy');
    assert.equal(busy.kind, 'busy');
    assert.equal(busy.record.finding.code, 'BENCH_BUSY');

    const rej = await runMode('reject2');
    assert.equal(rej.kind, 'rejected');
    assert.match(rej.diagnostic, /sha256 mismatch/);

    const rejContra = await runMode('reject2_contradictory');
    assert.equal(rejContra.kind, 'uncertain');
    assert.equal(rejContra.jobId, intent.jobId);
    assert.equal(rejContra.dispatchCouldHaveHappened, true);

    const ex1 = await runMode('exit1');
    assert.equal(ex1.kind, 'uncertain');
    assert.equal(ex1.jobId, intent.jobId);
    assert.equal(ex1.exitCode, 1);

    const sig = await runMode('signal');
    assert.equal(sig.kind, 'uncertain');
    assert.equal(sig.jobId, intent.jobId);

    const to = await runMode('timeout');
    assert.equal(to.kind, 'uncertain');
    assert.equal(to.jobId, intent.jobId);
    assert.equal(to.timedOut, true);

    const outOver = await runMode('stdout_overflow');
    assert.equal(outOver.kind, 'uncertain');
    assert.equal(outOver.jobId, intent.jobId);
    assert.equal(outOver.stdoutOverflowed, true);

    const errOver = await runMode('stderr_overflow');
    assert.equal(errOver.kind, 'rejected');
    assert.ok(Buffer.byteLength(errOver.stderr, 'utf8') <= 512);

    for (const mode of ['malformed', 'partial', 'trailing', 'mismatch', 'empty_exit0']) {
      const res = await runMode(mode);
      assert.equal(res.kind, 'uncertain', `expected uncertain for ${mode}`);
      assert.equal(res.jobId, intent.jobId);
      assert.equal(res.dispatchCouldHaveHappened, true);
    }

    // Missing executable -> dispatch could not have happened
    const missingRunner = createBenchRunner({
      ...baseCfg,
      executable: join(dir, 'does-not-exist'),
      prefixArgs: [],
    });
    const missingHealth = await missingRunner.health();
    assert.equal(missingHealth.kind, 'error');
    const missingRun = await missingRunner.run(intent);
    assert.equal(missingRun.kind, 'failed');
    assert.equal(missingRun.jobId, intent.jobId);
    assert.equal(missingRun.dispatchCouldHaveHappened, false);

    const busyHealth = await createBenchRunner({ ...baseCfg, extraEnv: { FAKE_MODE: 'health_busy' } }).health();
    assert.equal(busyHealth.kind, 'ok');
    assert.equal(busyHealth.status, 'BUSY');

    const unavailHealth = await createBenchRunner({ ...baseCfg, extraEnv: { FAKE_MODE: 'health_unavailable' } }).health();
    assert.equal(unavailHealth.kind, 'ok');
    assert.equal(unavailHealth.status, 'UNAVAILABLE');

    const timeoutHealth = await createBenchRunner({ ...baseCfg, extraEnv: { FAKE_MODE: 'timeout' } }).health();
    assert.equal(timeoutHealth.kind, 'error');
    assert.match(timeoutHealth.reason, /timed out/i);

    const malformedHealth = await createBenchRunner({ ...baseCfg, extraEnv: { FAKE_MODE: 'malformed' } }).health();
    assert.equal(malformedHealth.kind, 'error');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('runner.build invokes build with bounded 195s default deadline, decodes ADMITTED/REJECTED/UNAVAILABLE, and maps timeout/crash to UNAVAILABLE', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bench402-build-runner-'));
  try {
    const patchPath = join(dir, 'repair.patch');
    await writeFile(patchPath, '');
    const emptySha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    const baseCommit = '8354774b399a10b85958f195bffe9b5774083665';
    const script = join(dir, 'fake-build.mjs');
    await writeFile(
      script,
      `function main() {
       const mode = process.env.FAKE_BUILD_MODE;
       const argv = process.argv.slice(2);
       if (argv[0] !== 'build' || argv[1] !== '--base' || argv[3] !== '--diff') process.exit(2);
       if (mode === 'admitted') {
         console.log(JSON.stringify({ version: 1, command: 'build', base: argv[2], diffSha256: '${emptySha}', status: 'ADMITTED', imageSha256: '${'a'.repeat(64)}', imagePath: '/tmp/app.bin' }));
         process.exit(0);
       }
       if (mode === 'rejected') {
         console.log(JSON.stringify({ version: 1, command: 'build', base: argv[2], diffSha256: '${emptySha}', status: 'REJECTED', reason: { code: 'DIFF_POLICY', detail: 'only main/ble_adv.c may change' } }));
         process.exit(0);
       }
       if (mode === 'busy') {
         console.log(JSON.stringify({ version: 1, command: 'build', base: argv[2], diffSha256: '${emptySha}', status: 'UNAVAILABLE', reason: { code: 'BUILD_BUSY', detail: 'Another build is running' } }));
         process.exit(0);
       }
       if (mode === 'timeout') {
         setTimeout(() => process.exit(0), 5000);
         return;
       }
       if (mode === 'crash') {
         process.stderr.write('boom\\n');
         process.exit(1);
       }
       }
       main();
      `,
    );
    const { DEFAULT_BUILD_TIMEOUT_MS } = await import('../src/bench-runner.ts');
    assert.ok(DEFAULT_BUILD_TIMEOUT_MS >= 195_000, 'build timeout must allow 180s ESP-IDF deadline plus cleanup');

    const baseCfg: RunnerConfig = {
      executable: process.execPath,
      prefixArgs: [script],
      cwd: REPO_ROOT,
      profile: FIXTURE_PROFILE,
      buildTimeoutMs: 250,
    };

    const admitted = await createBenchRunner({ ...baseCfg, extraEnv: { FAKE_BUILD_MODE: 'admitted' } }).build({
      base: baseCommit,
      diffPath: patchPath,
      expectedDiffSha256: emptySha,
    });
    assert.equal(admitted.kind, 'admitted');
    assert.equal(admitted.record.imageSha256, 'a'.repeat(64));

    const rejected = await createBenchRunner({ ...baseCfg, extraEnv: { FAKE_BUILD_MODE: 'rejected' } }).build({
      base: baseCommit,
      diffPath: patchPath,
      expectedDiffSha256: emptySha,
    });
    assert.equal(rejected.kind, 'rejected');
    assert.equal(rejected.record.reason.code, 'DIFF_POLICY');

    const busy = await createBenchRunner({ ...baseCfg, extraEnv: { FAKE_BUILD_MODE: 'busy' } }).build({
      base: baseCommit,
      diffPath: patchPath,
      expectedDiffSha256: emptySha,
    });
    assert.equal(busy.kind, 'unavailable');
    assert.equal(busy.record.reason.code, 'BUILD_BUSY');

    const timedOut = await createBenchRunner({ ...baseCfg, extraEnv: { FAKE_BUILD_MODE: 'timeout' } }).build({
      base: baseCommit,
      diffPath: patchPath,
      expectedDiffSha256: emptySha,
    });
    assert.equal(timedOut.kind, 'unavailable');
    assert.equal(timedOut.record.reason.code, 'BUILD_TIMEOUT');

    const crashed = await createBenchRunner({ ...baseCfg, extraEnv: { FAKE_BUILD_MODE: 'crash' } }).build({
      base: baseCommit,
      diffPath: patchPath,
      expectedDiffSha256: emptySha,
    });
    assert.equal(crashed.kind, 'unavailable');
    assert.equal(crashed.record.reason.code, 'LAB_INTERNAL');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
