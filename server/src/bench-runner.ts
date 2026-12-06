import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import {
  FIXTURE_PROFILE,
  REPO_ROOT,
  getHardwareProfileSync,
  parseBuild,
  parseHealth,
  parseRun,
  type BenchBuildRecord,
  type BenchBusyRecord,
  type BenchFailRecord,
  type BenchHealthRecord,
  type BenchInfraErrorRecord,
  type BenchIntent,
  type BenchPassRecord,
  type BenchProfile,
  type HealthStatus,
} from './bench-record.ts';

export const DEFAULT_HEALTH_TIMEOUT_MS = 10_000;
export const DEFAULT_RUN_TIMEOUT_MS = 120_000;
export const DEFAULT_BUILD_TIMEOUT_MS = 195_000;
export const DEFAULT_MAX_STDOUT_BYTES = 1024 * 1024;
export const DEFAULT_MAX_STDERR_BYTES = 64 * 1024;

const ALLOWED_OS_ENV_KEYS = new Set([
  'path',
  'home',
  'tmpdir',
  'temp',
  'tmp',
  'lang',
  'lc_all',
  'lc_ctype',
  'term',
  'systemroot',
  'comspec',
  'windir',
  'pathext',
  'userprofile',
  'localappdata',
  'appdata',
  'os',
  'processor_architecture',
  'processor_architew6432',
  'programfiles',
  'programfiles(x86)',
  'programdata',
  'systemdrive',
  'homedrive',
  'homepath',
  'idf_tools_path',
  'idf_python_env_path',
  'pythonutf8',
]);

const FORBIDDEN_ENV_KEY_RE =
  /SIGNER|RPC|SECRET|MNEMONIC|PRIVATE|WALLET|TOKEN|EXPECTED_SENDER|PASSWORD|CREDENTIAL|AUTH/i;

export interface RunnerConfig {
  executable: string;
  prefixArgs?: string[];
  cwd: string;
  profile: BenchProfile;
  healthTimeoutMs?: number;
  runTimeoutMs?: number;
  buildTimeoutMs?: number;
  maxStdoutBytes?: number;
  maxStderrBytes?: number;
  extraEnv?: Record<string, string | undefined>;
}

export interface RawProcessResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  spawnError?: Error | null;
  timedOut: boolean;
  stdoutOverflowed: boolean;
  stderrOverflowed: boolean;
  stdout: string;
  stderr: string;
}

export type HealthOutcome =
  | {
      kind: 'ok';
      status: HealthStatus;
      record: BenchHealthRecord;
      stderr: string;
    }
  | {
      kind: 'error';
      reason: string;
      stderr: string;
      exitCode: number | null;
      signal: NodeJS.Signals | null;
    };

export type RunDispatchOutcome =
  | {
      kind: 'measured';
      jobId: string;
      record: BenchPassRecord | BenchFailRecord;
      stderr: string;
    }
  | {
      kind: 'infra_error';
      jobId: string;
      record: BenchInfraErrorRecord;
      stderr: string;
    }
  | {
      kind: 'busy';
      jobId: string;
      record: BenchBusyRecord;
      stderr: string;
    }
  | {
      kind: 'rejected';
      jobId: string;
      diagnostic: string;
      stderr: string;
    }
  | {
      kind: 'failed';
      jobId: string;
      reason: string;
      dispatchCouldHaveHappened: false;
      stderr: string;
    }
  | {
      kind: 'uncertain';
      jobId: string;
      reason: string;
      dispatchCouldHaveHappened: true;
      exitCode: number | null;
      signal: NodeJS.Signals | null;
      timedOut: boolean;
      stdoutOverflowed: boolean;
      stdout: string;
      stderr: string;
    };

export type BuildDispatchOutcome =
  | {
      kind: 'admitted';
      record: Extract<BenchBuildRecord, { status: 'ADMITTED' }>;
      stderr: string;
    }
  | {
      kind: 'rejected';
      record: Extract<BenchBuildRecord, { status: 'REJECTED' }>;
      stderr: string;
    }
  | {
      kind: 'unavailable';
      record: Extract<BenchBuildRecord, { status: 'UNAVAILABLE' }>;
      stderr: string;
    };

export interface BenchRunner {
  readonly config: RunnerConfig;
  health(): Promise<HealthOutcome>;
  run(intent: BenchIntent): Promise<RunDispatchOutcome>;
  build(params: { base: string; diffPath: string; expectedDiffSha256: string }): Promise<BuildDispatchOutcome>;
}

export function buildChildEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
  extraEnv?: Record<string, string | undefined>,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, val] of Object.entries(baseEnv)) {
    if (
      typeof val === 'string' &&
      ALLOWED_OS_ENV_KEYS.has(key.toLowerCase()) &&
      !FORBIDDEN_ENV_KEY_RE.test(key)
    ) {
      env[key] = val;
    }
  }
  if (extraEnv) {
    for (const [key, val] of Object.entries(extraEnv)) {
      if (typeof val !== 'string') continue;
      if (FORBIDDEN_ENV_KEY_RE.test(key)) {
        throw Error(`Refusing to pass sensitive environment variable ${key} to bench child`);
      }
      env[key] = val;
    }
  }
  return env;
}

export function createMockRunnerConfig(options?: {
  cwd?: string;
  scriptPath?: string;
  extraEnv?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
}): RunnerConfig {
  const scriptPath = options?.scriptPath ?? resolve(REPO_ROOT, 'scripts/mock-bench.sh');
  const platform = options?.platform ?? process.platform;
  const isWinShellScript = platform === 'win32' && scriptPath.endsWith('.sh');
  return {
    executable: isWinShellScript ? 'bash' : scriptPath,
    prefixArgs: isWinShellScript ? [scriptPath] : [],
    cwd: options?.cwd ?? REPO_ROOT,
    profile: FIXTURE_PROFILE,
    healthTimeoutMs: DEFAULT_HEALTH_TIMEOUT_MS,
    runTimeoutMs: DEFAULT_RUN_TIMEOUT_MS,
    maxStdoutBytes: DEFAULT_MAX_STDOUT_BYTES,
    maxStderrBytes: DEFAULT_MAX_STDERR_BYTES,
    extraEnv: options?.extraEnv,
  };
}

export function createHardwareRunnerConfig(options: {
  pythonExecutable: string;
  benchPyPath?: string;
  benchStateDir?: string;
  cwd?: string;
  profile?: BenchProfile;
}): RunnerConfig {
  const benchPyPath = resolve(options.benchPyPath ?? resolve(REPO_ROOT, 'firmware/runner/bench.py'));
  const extraEnv: Record<string, string | undefined> = {};
  if (options.benchStateDir) {
    extraEnv.BENCH402_STATE = options.benchStateDir;
  }
  return {
    executable: options.pythonExecutable,
    prefixArgs: [benchPyPath],
    cwd: options.cwd ?? REPO_ROOT,
    profile: options.profile ?? getHardwareProfileSync(),
    healthTimeoutMs: DEFAULT_HEALTH_TIMEOUT_MS,
    runTimeoutMs: DEFAULT_RUN_TIMEOUT_MS,
    maxStdoutBytes: DEFAULT_MAX_STDOUT_BYTES,
    maxStderrBytes: DEFAULT_MAX_STDERR_BYTES,
    extraEnv,
  };
}

export function decodeHealthResult(raw: RawProcessResult, profile: BenchProfile): HealthOutcome {
  if (raw.spawnError) {
    return {
      kind: 'error',
      reason: `Failed to start health check: ${raw.spawnError.message}`,
      stderr: raw.stderr,
      exitCode: raw.exitCode,
      signal: raw.signal,
    };
  }
  if (raw.timedOut) {
    return {
      kind: 'error',
      reason: 'Health check timed out',
      stderr: raw.stderr,
      exitCode: raw.exitCode,
      signal: raw.signal,
    };
  }
  if (raw.stdoutOverflowed) {
    return {
      kind: 'error',
      reason: 'Health check stdout exceeded cap',
      stderr: raw.stderr,
      exitCode: raw.exitCode,
      signal: raw.signal,
    };
  }
  if (raw.signal !== null || raw.exitCode !== 0) {
    return {
      kind: 'error',
      reason: raw.signal
        ? `Health check terminated by signal ${raw.signal}`
        : `Health check exited with code ${raw.exitCode}`,
      stderr: raw.stderr,
      exitCode: raw.exitCode,
      signal: raw.signal,
    };
  }
  const trimmed = raw.stdout.trim();
  if (!trimmed) {
    return {
      kind: 'error',
      reason: 'Health check produced empty stdout on exit 0',
      stderr: raw.stderr,
      exitCode: raw.exitCode,
      signal: raw.signal,
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    return {
      kind: 'error',
      reason: `Health check produced malformed JSON: ${(err as Error).message}`,
      stderr: raw.stderr,
      exitCode: raw.exitCode,
      signal: raw.signal,
    };
  }
  try {
    const record = parseHealth(parsed, profile);
    return {
      kind: 'ok',
      status: record.status,
      record,
      stderr: raw.stderr,
    };
  } catch (err) {
    return {
      kind: 'error',
      reason: `Health record failed validation: ${(err as Error).message}`,
      stderr: raw.stderr,
      exitCode: raw.exitCode,
      signal: raw.signal,
    };
  }
}

export function decodeRunResult(
  raw: RawProcessResult,
  intent: BenchIntent,
  profile: BenchProfile,
): RunDispatchOutcome {
  if (raw.spawnError) {
    return {
      kind: 'failed',
      jobId: intent.jobId,
      reason: `Failed to start bench runner: ${raw.spawnError.message}`,
      dispatchCouldHaveHappened: false,
      stderr: raw.stderr,
    };
  }

  const uncertain = (reason: string): RunDispatchOutcome => ({
    kind: 'uncertain',
    jobId: intent.jobId,
    reason,
    dispatchCouldHaveHappened: true,
    exitCode: raw.exitCode,
    signal: raw.signal,
    timedOut: raw.timedOut,
    stdoutOverflowed: raw.stdoutOverflowed,
    stdout: raw.stdout,
    stderr: raw.stderr,
  });

  if (raw.timedOut) {
    return uncertain('Bench runner exceeded run deadline');
  }
  if (raw.stdoutOverflowed) {
    return uncertain('Bench runner stdout exceeded maximum byte cap');
  }
  if (raw.signal !== null) {
    return uncertain(`Bench runner terminated by signal ${raw.signal}`);
  }
  if (raw.exitCode === 2) {
    if (raw.stdout.trim().length > 0) {
      return uncertain('Contradictory exit 2 with non-empty stdout');
    }
    return {
      kind: 'rejected',
      jobId: intent.jobId,
      diagnostic: raw.stderr.trim() || 'Runner rejected job arguments or image admission (exit 2)',
      stderr: raw.stderr,
    };
  }
  if (raw.exitCode !== 0) {
    return uncertain(`Bench runner exited with unexpected code ${raw.exitCode}`);
  }

  const trimmed = raw.stdout.trim();
  if (!trimmed) {
    return uncertain('Bench runner exited 0 with empty stdout');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    return uncertain(`Bench runner produced malformed or multi-record JSON: ${(err as Error).message}`);
  }

  let record;
  try {
    record = parseRun(parsed, intent, profile);
  } catch (err) {
    return uncertain(`Bench run record failed validation: ${(err as Error).message}`);
  }

  if (record.outcome === 'PASS' || record.outcome === 'FAIL') {
    return { kind: 'measured', jobId: intent.jobId, record, stderr: raw.stderr };
  }
  if (record.outcome === 'INFRA_ERROR') {
    return { kind: 'infra_error', jobId: intent.jobId, record, stderr: raw.stderr };
  }
  return { kind: 'busy', jobId: intent.jobId, record, stderr: raw.stderr };
}

export function decodeBuildResult(
  raw: RawProcessResult,
  params: { base: string; expectedDiffSha256: string },
): BuildDispatchOutcome {
  const unavailable = (
    code: 'BUILD_ENV' | 'BUILD_TIMEOUT' | 'LAB_INTERNAL',
    detail: string,
  ): BuildDispatchOutcome => ({
    kind: 'unavailable',
    record: {
      version: 1,
      command: 'build',
      base: params.base,
      diffSha256: params.expectedDiffSha256,
      status: 'UNAVAILABLE',
      reason: { code, detail },
    },
    stderr: raw.stderr,
  });

  if (raw.spawnError) {
    return unavailable('BUILD_ENV', `Failed to start build runner: ${raw.spawnError.message}`);
  }
  if (raw.timedOut) {
    return unavailable('BUILD_TIMEOUT', 'Lab build exceeded deadline and was terminated.');
  }
  if (raw.stdoutOverflowed) {
    return unavailable('LAB_INTERNAL', 'Build runner stdout exceeded maximum byte cap.');
  }
  if (raw.signal !== null || raw.exitCode !== 0) {
    return unavailable(
      'LAB_INTERNAL',
      raw.signal ? `Build runner terminated by signal ${raw.signal}.` : `Build runner exited with code ${raw.exitCode}.`,
    );
  }
  const trimmed = raw.stdout.trim();
  if (!trimmed) {
    return unavailable('LAB_INTERNAL', 'Build runner exited 0 with empty stdout.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    return unavailable('LAB_INTERNAL', `Build runner produced malformed JSON: ${(err as Error).message}`);
  }
  let record: BenchBuildRecord;
  try {
    record = parseBuild(parsed, params.base, params.expectedDiffSha256);
  } catch (err) {
    return unavailable('LAB_INTERNAL', `Build record failed validation: ${(err as Error).message}`);
  }
  if (record.status === 'ADMITTED') {
    return { kind: 'admitted', record, stderr: raw.stderr };
  }
  if (record.status === 'REJECTED') {
    return { kind: 'rejected', record, stderr: raw.stderr };
  }
  return { kind: 'unavailable', record, stderr: raw.stderr };
}

function spawnBounded(
  executable: string,
  args: string[],
  options: {
    cwd: string;
    env: Record<string, string>;
    timeoutMs: number;
    maxStdoutBytes: number;
    maxStderrBytes: number;
  },
): Promise<RawProcessResult> {
  return new Promise((resolvePromise) => {
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let stdoutOverflowed = false;
    let stderrOverflowed = false;
    let timedOut = false;
    let spawnError: Error | null = null;
    let settled = false;
    let killEscalation: NodeJS.Timeout | null = null;

    const child = spawn(executable, args, {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const terminateChild = () => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore if already dead
      }
      if (!killEscalation) {
        killEscalation = setTimeout(() => {
          try {
            child.kill('SIGKILL');
          } catch {
            // ignore
          }
        }, 500);
        killEscalation.unref();
      }
    };

    const deadlineTimer = setTimeout(() => {
      timedOut = true;
      terminateChild();
    }, options.timeoutMs);
    deadlineTimer.unref();

    const finish = (exitCode: number | null, signal: NodeJS.Signals | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadlineTimer);
      if (killEscalation) clearTimeout(killEscalation);
      resolvePromise({
        exitCode,
        signal,
        spawnError,
        timedOut,
        stdoutOverflowed,
        stderrOverflowed,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
      });
    };

    child.stdout.on('data', (chunk: Buffer) => {
      if (stdoutOverflowed) return;
      if (stdoutBytes + chunk.length > options.maxStdoutBytes) {
        const remaining = Math.max(0, options.maxStdoutBytes - stdoutBytes);
        if (remaining > 0) {
          stdoutChunks.push(chunk.subarray(0, remaining));
          stdoutBytes += remaining;
        }
        stdoutOverflowed = true;
        terminateChild();
        return;
      }
      stdoutChunks.push(chunk);
      stdoutBytes += chunk.length;
    });

    child.stderr.on('data', (chunk: Buffer) => {
      if (stderrOverflowed) return;
      if (stderrBytes + chunk.length > options.maxStderrBytes) {
        const remaining = Math.max(0, options.maxStderrBytes - stderrBytes);
        if (remaining > 0) {
          stderrChunks.push(chunk.subarray(0, remaining));
          stderrBytes += remaining;
        }
        stderrOverflowed = true;
        return;
      }
      stderrChunks.push(chunk);
      stderrBytes += chunk.length;
    });

    child.stdout.on('error', () => {
      // Closed/errored stream handled at close
    });
    child.stderr.on('error', () => {
      // Closed/errored stream handled at close
    });

    child.on('error', (err) => {
      spawnError = err;
      if (child.pid === undefined) {
        finish(null, null);
      }
    });

    child.on('close', (code, signal) => {
      finish(code, signal);
    });
  });
}

export function createBenchRunner(
  config: RunnerConfig,
  options?: { baseEnv?: NodeJS.ProcessEnv },
): BenchRunner {
  const prefixArgs = config.prefixArgs ?? [];
  const healthTimeoutMs = config.healthTimeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS;
  const runTimeoutMs = config.runTimeoutMs ?? DEFAULT_RUN_TIMEOUT_MS;
  const buildTimeoutMs = config.buildTimeoutMs ?? DEFAULT_BUILD_TIMEOUT_MS;
  const maxStdoutBytes = config.maxStdoutBytes ?? DEFAULT_MAX_STDOUT_BYTES;
  const maxStderrBytes = config.maxStderrBytes ?? DEFAULT_MAX_STDERR_BYTES;

  return {
    config,
    async health(): Promise<HealthOutcome> {
      const env = buildChildEnv(options?.baseEnv, config.extraEnv);
      const raw = await spawnBounded(config.executable, [...prefixArgs, 'health'], {
        cwd: config.cwd,
        env,
        timeoutMs: healthTimeoutMs,
        maxStdoutBytes,
        maxStderrBytes,
      });
      return decodeHealthResult(raw, config.profile);
    },
    async run(intent: BenchIntent): Promise<RunDispatchOutcome> {
      if (intent.expectedSource !== config.profile.source || intent.benchId !== config.profile.benchId) {
        throw Error(
          `Intent (${intent.expectedSource}/${intent.benchId}) does not match runner profile (${config.profile.source}/${config.profile.benchId})`,
        );
      }
      const env = buildChildEnv(options?.baseEnv, config.extraEnv);
      const args = [
        ...prefixArgs,
        'run',
        '--job',
        intent.jobId,
        '--recipe',
        intent.recipe,
        '--image',
        intent.imagePath,
        '--expected-name',
        intent.expectedName,
      ];
      const raw = await spawnBounded(config.executable, args, {
        cwd: config.cwd,
        env,
        timeoutMs: runTimeoutMs,
        maxStdoutBytes,
        maxStderrBytes,
      });
      return decodeRunResult(raw, intent, config.profile);
    },
    async build(params: { base: string; diffPath: string; expectedDiffSha256: string }): Promise<BuildDispatchOutcome> {
      const env = buildChildEnv(options?.baseEnv, config.extraEnv);
      const args = [...prefixArgs, 'build', '--base', params.base, '--diff', params.diffPath];
      const raw = await spawnBounded(config.executable, args, {
        cwd: config.cwd,
        env,
        timeoutMs: buildTimeoutMs,
        maxStdoutBytes,
        maxStderrBytes,
      });
      return decodeBuildResult(raw, {
        base: params.base,
        expectedDiffSha256: params.expectedDiffSha256,
      });
    },
  };
}
