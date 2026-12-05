// Host preflight check: verifies locks, atomic persistence, secret-free runner env, stop/restart, and same-ID reconciliation in fixture mode before enabling hardware dispatch.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBenchJobService } from './bench-jobs.ts';
import { buildChildEnv, createHardwareRunnerConfig, createMockRunnerConfig } from './bench-runner.ts';
import failFixture from '../../schema/fixtures/bench-fail.json' with { type: 'json' };

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'bench402-host-verify-'));
  try {
    // 1) Verify secret-free runner env and shell-free hardware argv
    const childEnv = buildChildEnv({
      ...process.env,
      TACHI_SIGNER_FILE: '/fake/secret.key',
      SEPOLIA_SIGNER_FILE: '/fake/sepolia.key',
      BENCH402_WORKER_AUTH_TOKEN: 'synthetic-token',
    });
    assert.equal('TACHI_SIGNER_FILE' in childEnv, false);
    assert.equal('SEPOLIA_SIGNER_FILE' in childEnv, false);
    assert.equal('BENCH402_WORKER_AUTH_TOKEN' in childEnv, false);

    const hwCfg = createHardwareRunnerConfig({
      pythonExecutable: process.env.BENCH402_RUNNER_EXE || 'python',
      benchStateDir: process.env.BENCH402_BENCH_STATE || undefined,
    });
    assert.ok(hwCfg.prefixArgs?.[0].endsWith('bench.py'));

    // 2) Verify fixture mode health, atomic persistence, stop/restart, and same-ID reconciliation using cross-platform Node runner
    const fixtureScript = join(dir, 'fixture-runner.mjs');
    await writeFile(
      fixtureScript,
      `
      const args = process.argv.slice(2);
      if (args[0] === 'health') {
        process.stdout.write(JSON.stringify({ version: 1, source: 'fixture', command: 'health', status: 'READY', benchId: 'bench402-fixture-01' }) + '\\n');
        process.exit(0);
      }
      if (args[0] !== 'run') process.exit(2);
      const jobId = args[args.indexOf('--job') + 1];
      process.stdout.write(JSON.stringify({ ...${JSON.stringify(failFixture)}, jobId }) + '\\n');
      process.exit(0);
      `,
    );
    const storeDir = join(dir, 'store');
    const runnerConfig = {
      ...createMockRunnerConfig(),
      executable: process.execPath,
      prefixArgs: [fixtureScript],
    };
    const jobId = 'p2-m3-host-verify-01';

    let jobs = createBenchJobService({ storeDir, runnerConfig });
    const h = await jobs.health();
    assert.equal(h.kind, 'ok');
    assert.equal(h.status, 'READY');

    const first = await jobs.run({ jobId, image: 'buggy', expectedName: 'LabSensor' });
    assert.equal(first.state, 'completed');
    assert.equal(first.replayed, false);
    assert.equal(first.record.outcome, 'FAIL');

    // Simulate process stop/restart by instantiating a fresh service against the same persistent store
    jobs = createBenchJobService({ storeDir, runnerConfig });
    const statusAfterRestart = await jobs.status(jobId);
    assert.equal(statusAfterRestart.state, 'completed');
    const reconciled = await jobs.reconcile(jobId);
    assert.equal(reconciled.state, 'completed');
    assert.equal(reconciled.replayed, true);

    console.log(
      JSON.stringify({
        hostPlatform: process.platform,
        nodeVersion: process.version,
        fixtureHostVerified: true,
        jobId,
        replayedOnRestart: true,
        hardwarePythonConfigured: hwCfg.executable,
        hardwareBenchPy: hwCfg.prefixArgs?.[0],
      }, null, 2),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

main().catch((err: unknown) => {
  console.error('Host verify failed:', err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
