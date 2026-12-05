import { pathToFileURL } from 'node:url';
import {
  assertImageSelection,
  generateJobId,
  validateJobId,
  type ImageSelection,
} from './bench-record.ts';
import { createMockRunnerConfig, type RunnerConfig } from './bench-runner.ts';
import { createBenchJobService, DEFAULT_JOB_STORE_DIR } from './bench-jobs.ts';

function usage(): never {
  console.error(
    'Usage:\n' +
      '  bench-cli health\n' +
      '  bench-cli run [--job <id>] --image <buggy|fixed> --expected-name <name>\n' +
      '  bench-cli status --job <id>\n' +
      '  bench-cli reconcile --job <id>',
  );
  process.exit(2);
}

function parseFlags(argv: string[]): Map<string, string> {
  const flags = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (!flag.startsWith('--') || i + 1 >= argv.length) {
      usage();
    }
    const val = argv[i + 1];
    if (!val || flags.has(flag)) {
      usage();
    }
    flags.set(flag, val);
    i += 1;
  }
  return flags;
}

function resolveRunnerConfig(): RunnerConfig {
  const base = createMockRunnerConfig();
  const exe = process.env.BENCH402_RUNNER_EXE;
  if (!exe) {
    return base;
  }
  const prefix = process.env.BENCH402_RUNNER_PREFIX ? [process.env.BENCH402_RUNNER_PREFIX] : [];
  const extraEnv = process.env.FAKE_DELAY_MS ? { FAKE_DELAY_MS: process.env.FAKE_DELAY_MS } : undefined;
  return {
    ...base,
    executable: exe,
    prefixArgs: prefix,
    extraEnv,
  };
}

export async function runBenchCli(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (!command) usage();

  const service = createBenchJobService({
    storeDir: process.env.BENCH402_JOB_DIR || DEFAULT_JOB_STORE_DIR,
    runnerConfig: resolveRunnerConfig(),
  });

  if (command === 'health') {
    if (rest.length !== 0) usage();
    const res = await service.health();
    if (res.kind === 'ok') {
      console.log(JSON.stringify(res.record));
      return 0;
    }
    console.error(`health failed: ${res.reason}`);
    return 1;
  }

  if (command === 'run') {
    const flags = parseFlags(rest);
    const imageRaw = flags.get('--image');
    const expectedName = flags.get('--expected-name');
    const jobRaw = flags.get('--job');
    for (const key of flags.keys()) {
      if (key !== '--job' && key !== '--image' && key !== '--expected-name') usage();
    }
    if (!imageRaw || !expectedName) usage();
    let image: ImageSelection;
    let jobId: string;
    try {
      assertImageSelection(imageRaw);
      image = imageRaw;
      jobId = jobRaw ? validateJobId(jobRaw) : generateJobId();
    } catch (err) {
      console.error((err as Error).message);
      return 2;
    }

    let result;
    try {
      result = await service.run({ jobId, image, expectedName });
    } catch (err) {
      const msg = (err as Error).message;
      console.error(msg);
      return /conflict/i.test(msg) ? 2 : 1;
    }

    if (result.state === 'completed') {
      console.log(
        JSON.stringify({
          jobId: result.intent.jobId,
          state: 'completed',
          replayed: result.replayed,
          outcome: result.record.outcome,
          finding: result.record.finding,
          record: result.record,
        }),
      );
      return 0;
    }
    if (result.state === 'rejected') {
      console.error(result.diagnostic);
      return 2;
    }
    console.log(JSON.stringify(result));
    return 1;
  }

  if (command === 'status') {
    const flags = parseFlags(rest);
    const jobRaw = flags.get('--job');
    if (flags.size !== 1 || !jobRaw) usage();
    let jobId: string;
    try {
      jobId = validateJobId(jobRaw);
    } catch (err) {
      console.error((err as Error).message);
      return 2;
    }
    const status = await service.status(jobId);
    console.log(JSON.stringify(status));
    return status.state === 'not_found' ? 1 : 0;
  }

  if (command === 'reconcile') {
    const flags = parseFlags(rest);
    const jobRaw = flags.get('--job');
    if (flags.size !== 1 || !jobRaw) usage();
    let jobId: string;
    try {
      jobId = validateJobId(jobRaw);
    } catch (err) {
      console.error((err as Error).message);
      return 2;
    }
    const result = await service.reconcile(jobId);
    if (result.state === 'completed') {
      console.log(
        JSON.stringify({
          jobId: result.intent.jobId,
          state: 'completed',
          replayed: result.replayed,
          outcome: result.record.outcome,
          finding: result.record.finding,
          record: result.record,
        }),
      );
      return 0;
    }
    if (result.state === 'rejected') {
      console.error(result.diagnostic);
      return 2;
    }
    console.log(JSON.stringify(result));
    return 1;
  }

  usage();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runBenchCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err: unknown) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    });
}
