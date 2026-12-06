import { mkdir, readFile, readdir, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { durableCreate, syncDir } from './operations.ts';
import {
  REPO_ROOT,
  admitBuiltImage,
  admitImage,
  createIntent,
  jobIdCanonicalKey,
  parseRun,
  validateJobId,
  type BenchBusyRecord,
  type BenchFailRecord,
  type BenchInfraErrorRecord,
  type BenchIntent,
  type BenchPassRecord,
  type ImageSelection,
  type RunImageSelection,
} from './bench-record.ts';
import {
  createBenchRunner,
  type BuildDispatchOutcome,
  type HealthOutcome,
  type RunnerConfig,
} from './bench-runner.ts';

export const DEFAULT_JOB_STORE_DIR = resolve(REPO_ROOT, 'server/.bench-jobs');

interface PersistedIntentFile {
  version: 1;
  intent: BenchIntent;
  createdAt: string;
}

interface PersistedCompleteFile {
  version: 1;
  intent: BenchIntent;
  record: BenchPassRecord | BenchFailRecord | BenchInfraErrorRecord;
  completedAt: string;
}

interface PersistedUncertaintyFile {
  version: 1;
  jobId: string;
  reason: string;
  dispatchCouldHaveHappened: boolean;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  stdoutOverflowed: boolean;
  stderr: string;
  recordedAt: string;
}

interface DispatchLockFile {
  pid: number;
  jobId: string;
  acquiredAt: string;
}

export type JobRunResult =
  | {
      state: 'completed';
      replayed: boolean;
      intent: BenchIntent;
      record: BenchPassRecord | BenchFailRecord | BenchInfraErrorRecord;
    }
  | {
      state: 'busy';
      jobId: string;
      reason: string;
      record?: BenchBusyRecord;
    }
  | {
      state: 'rejected';
      jobId: string;
      diagnostic: string;
    }
  | {
      state: 'failed';
      jobId: string;
      reason: string;
    }
  | {
      state: 'unresolved';
      jobId: string;
      reason: string;
      intent: BenchIntent;
    };

export type JobStatusResult =
  | {
      state: 'completed';
      jobId: string;
      activeDispatcher: boolean;
      intent: BenchIntent;
      record: BenchPassRecord | BenchFailRecord | BenchInfraErrorRecord;
      completedAt: string;
    }
  | {
      state: 'unresolved';
      jobId: string;
      activeDispatcher: boolean;
      activePid: number | null;
      staleLockPid: number | null;
      intent: BenchIntent;
      uncertainty: PersistedUncertaintyFile | null;
    }
  | {
      state: 'not_found';
      jobId: string;
      activeDispatcher: boolean;
    };

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function intentsEqual(a: BenchIntent, b: BenchIntent): boolean {
  return (
    a.jobId === b.jobId &&
    a.recipe === b.recipe &&
    a.expectedName === b.expectedName &&
    a.image === b.image &&
    a.imagePath === b.imagePath &&
    a.admittedSha256 === b.admittedSha256 &&
    a.expectedSource === b.expectedSource &&
    a.benchId === b.benchId &&
    a.build?.buildId === b.build?.buildId &&
    a.build?.base === b.build?.base &&
    a.build?.diffSha256 === b.build?.diffSha256
  );
}

async function ensureStoreDirs(storeDir: string): Promise<string> {
  const jobsDir = join(storeDir, 'jobs');
  await mkdir(jobsDir, { recursive: true, mode: 0o700 });
  await syncDir(dirname(jobsDir));
  await syncDir(jobsDir);
  return jobsDir;
}

async function readDispatchLock(lockPath: string): Promise<{
  exists: boolean;
  lock: DispatchLockFile | null;
  alive: boolean;
}> {
  let raw: string;
  try {
    raw = await readFile(lockPath, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { exists: false, lock: null, alive: false };
    }
    throw err;
  }
  try {
    const parsed = JSON.parse(raw) as DispatchLockFile;
    if (typeof parsed?.pid !== 'number' || typeof parsed?.jobId !== 'string') {
      return { exists: true, lock: null, alive: false };
    }
    return { exists: true, lock: parsed, alive: isProcessAlive(parsed.pid) };
  } catch {
    return { exists: true, lock: null, alive: false };
  }
}

export function createBenchJobService(options: {
  storeDir?: string;
  runnerConfig: RunnerConfig;
}) {
  const storeDir = resolve(options.storeDir ?? DEFAULT_JOB_STORE_DIR);
  const runnerConfig = options.runnerConfig;
  const runner = createBenchRunner(runnerConfig);

  const lockPath = join(storeDir, 'dispatch.lock');
  const takeoverLockPath = join(storeDir, 'dispatch.takeover.lock');
  const jobsDir = join(storeDir, 'jobs');

  const intentPathFor = (canonicalKey: string) => join(jobsDir, `${canonicalKey}.intent.json`);
  const completePathFor = (canonicalKey: string) => join(jobsDir, `${canonicalKey}.complete.json`);
  const uncertaintyPathFor = (canonicalKey: string) => join(jobsDir, `${canonicalKey}.uncertainty.json`);

  async function readValidatedIntent(canonicalKey: string, expectedExactJobId?: string): Promise<PersistedIntentFile | null> {
    let raw: string;
    try {
      raw = await readFile(intentPathFor(canonicalKey), 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
    let parsed: PersistedIntentFile;
    try {
      parsed = JSON.parse(raw) as PersistedIntentFile;
    } catch (err) {
      throw Error(`Corrupt intent file for ${canonicalKey}: ${(err as Error).message}`);
    }
    if (!parsed || parsed.version !== 1 || !parsed.intent || typeof parsed.intent.jobId !== 'string') {
      throw Error(`Corrupt intent metadata for ${canonicalKey}`);
    }
    if (expectedExactJobId !== undefined && parsed.intent.jobId !== expectedExactJobId) {
      throw Error(
        `Job ID conflict (case-only collision): ${expectedExactJobId} collides with existing job ${parsed.intent.jobId}`,
      );
    }
    return parsed;
  }

  async function readValidatedCompletion(
    canonicalKey: string,
    intent: BenchIntent,
  ): Promise<PersistedCompleteFile | null> {
    let raw: string;
    try {
      raw = await readFile(completePathFor(canonicalKey), 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
    let parsed: PersistedCompleteFile;
    try {
      parsed = JSON.parse(raw) as PersistedCompleteFile;
    } catch (err) {
      throw Error(`Corrupt completion record for job ${intent.jobId}: ${(err as Error).message}`);
    }
    if (!parsed || parsed.version !== 1 || !parsed.record || !parsed.intent || !intentsEqual(parsed.intent, intent)) {
      throw Error(`Corrupt completion record for job ${intent.jobId}: intent mismatch`);
    }
    const validated = parseRun(parsed.record, intent, runnerConfig.profile);
    if (validated.outcome === 'BUSY') {
      throw Error(`Corrupt completion record for job ${intent.jobId}: BUSY is not a terminal completion`);
    }
    return {
      version: 1,
      intent: parsed.intent,
      record: validated,
      completedAt: parsed.completedAt,
    };
  }

  async function readUncertainty(canonicalKey: string): Promise<PersistedUncertaintyFile | null> {
    try {
      const raw = await readFile(uncertaintyPathFor(canonicalKey), 'utf8');
      return JSON.parse(raw) as PersistedUncertaintyFile;
    } catch {
      return null;
    }
  }

  async function findUnresolvedJobs(): Promise<string[]> {
    let entries: string[];
    try {
      entries = await readdir(jobsDir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
    const unresolved: string[] = [];
    for (const entry of entries) {
      if (!entry.endsWith('.intent.json')) continue;
      const key = entry.slice(0, -'.intent.json'.length);
      const intentFile = await readValidatedIntent(key);
      if (!intentFile) continue;
      try {
        const comp = await readValidatedCompletion(key, intentFile.intent);
        if (!comp) unresolved.push(intentFile.intent.jobId);
      } catch {
        // Corrupt completion also blocks any new job.
        unresolved.push(intentFile.intent.jobId);
      }
    }
    return unresolved;
  }

  async function acquireDispatchLock(
    jobId: string,
    allowStaleTakeoverForJob: boolean,
  ): Promise<{ acquired: true } | { acquired: false; kind: 'busy' | 'stale'; reason: string }> {
    const lockData: DispatchLockFile = {
      pid: process.pid,
      jobId,
      acquiredAt: new Date().toISOString(),
    };
    try {
      await durableCreate(lockPath, lockData);
      return { acquired: true };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw err;
      }
    }

    const existing = await readDispatchLock(lockPath);
    if (!existing.exists) {
      return { acquired: false, kind: 'busy', reason: 'Bench dispatch lock changed concurrently; retry' };
    }
    if (existing.alive) {
      return {
        acquired: false,
        kind: 'busy',
        reason: `Bench busy: active dispatcher pid=${existing.lock?.pid} running job=${existing.lock?.jobId}`,
      };
    }
    if (!allowStaleTakeoverForJob) {
      return {
        acquired: false,
        kind: 'stale',
        reason: `Unresolved or stale dispatcher lock for job=${existing.lock?.jobId ?? 'unknown'} (pid=${existing.lock?.pid ?? 'unknown'}); reconcile before starting a new job`,
      };
    }

    // Reclaim a dead-PID lock exclusively under takeoverLockPath.
    await durableCreate(takeoverLockPath, { pid: process.pid, jobId, acquiredAt: new Date().toISOString() });
    try {
      const recheck = await readDispatchLock(lockPath);
      if (recheck.exists && recheck.alive) {
        return {
          acquired: false,
          kind: 'busy',
          reason: `Bench busy: active dispatcher pid=${recheck.lock?.pid} running job=${recheck.lock?.jobId}`,
        };
      }
      if (recheck.exists) {
        await unlink(lockPath).catch(() => {});
      }
      await durableCreate(lockPath, lockData);
      return { acquired: true };
    } finally {
      await unlink(takeoverLockPath).catch(() => {});
    }
  }

  async function releaseDispatchLock(): Promise<void> {
    await unlink(lockPath).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') throw err;
    });
  }

  async function clearStaleLockIfMatching(jobId: string): Promise<boolean> {
    const existing = await readDispatchLock(lockPath);
    if (!existing.exists || existing.alive || existing.lock?.jobId !== jobId) {
      return false;
    }
    await durableCreate(takeoverLockPath, {
      pid: process.pid,
      jobId,
      acquiredAt: new Date().toISOString(),
    });
    try {
      const recheck = await readDispatchLock(lockPath);
      if (recheck.exists && !recheck.alive && recheck.lock?.jobId === jobId) {
        await unlink(lockPath).catch((err: NodeJS.ErrnoException) => {
          if (err.code !== 'ENOENT') throw err;
        });
        return true;
      }
      return false;
    } finally {
      await unlink(takeoverLockPath).catch(() => {});
    }
  }

  async function writeUncertainty(
    canonicalKey: string,
    payload: PersistedUncertaintyFile,
  ): Promise<void> {
    await unlink(uncertaintyPathFor(canonicalKey)).catch(() => {});
    await durableCreate(uncertaintyPathFor(canonicalKey), payload);
  }

  async function executeAndPersist(
    canonicalKey: string,
    intent: BenchIntent,
    preserveIntentOnNonTerminal: boolean,
  ): Promise<JobRunResult> {
    const outcome = await runner.run(intent);

    if (outcome.kind === 'measured' || outcome.kind === 'infra_error') {
      const completed: PersistedCompleteFile = {
        version: 1,
        intent,
        record: outcome.record,
        completedAt: new Date().toISOString(),
      };
      await durableCreate(completePathFor(canonicalKey), completed);
      await unlink(uncertaintyPathFor(canonicalKey)).catch(() => {});
      return {
        state: 'completed',
        replayed: false,
        intent,
        record: outcome.record,
      };
    }

    if (outcome.kind === 'busy') {
      // On initial dispatch zero executions occurred, so release the attempt slot.
      // During reconcile keep the existing unresolved intent intact.
      if (!preserveIntentOnNonTerminal) {
        await unlink(intentPathFor(canonicalKey)).catch(() => {});
      }
      return {
        state: 'busy',
        jobId: intent.jobId,
        reason: outcome.record.finding.detail,
        record: outcome.record,
      };
    }

    if (outcome.kind === 'rejected') {
      if (!preserveIntentOnNonTerminal) {
        await unlink(intentPathFor(canonicalKey)).catch(() => {});
      } else {
        await writeUncertainty(canonicalKey, {
          version: 1,
          jobId: intent.jobId,
          reason: outcome.diagnostic,
          dispatchCouldHaveHappened: false,
          exitCode: 2,
          signal: null,
          timedOut: false,
          stdoutOverflowed: false,
          stderr: outcome.stderr,
          recordedAt: new Date().toISOString(),
        });
      }
      return {
        state: 'rejected',
        jobId: intent.jobId,
        diagnostic: outcome.diagnostic,
      };
    }

    if (outcome.kind === 'failed') {
      if (!preserveIntentOnNonTerminal) {
        await unlink(intentPathFor(canonicalKey)).catch(() => {});
      } else {
        await writeUncertainty(canonicalKey, {
          version: 1,
          jobId: intent.jobId,
          reason: outcome.reason,
          dispatchCouldHaveHappened: outcome.dispatchCouldHaveHappened,
          exitCode: null,
          signal: null,
          timedOut: false,
          stdoutOverflowed: false,
          stderr: outcome.stderr,
          recordedAt: new Date().toISOString(),
        });
      }
      return {
        state: 'failed',
        jobId: intent.jobId,
        reason: outcome.reason,
      };
    }

    // Ambiguous / lost response: preserve intent as unresolved and record diagnostics.
    await writeUncertainty(canonicalKey, {
      version: 1,
      jobId: intent.jobId,
      reason: outcome.reason,
      dispatchCouldHaveHappened: outcome.dispatchCouldHaveHappened,
      exitCode: outcome.exitCode,
      signal: outcome.signal,
      timedOut: outcome.timedOut,
      stdoutOverflowed: outcome.stdoutOverflowed,
      stderr: outcome.stderr,
      recordedAt: new Date().toISOString(),
    });
    return {
      state: 'unresolved',
      jobId: intent.jobId,
      reason: outcome.reason,
      intent,
    };
  }

  return {
    storeDir,
    async isDispatchActive(): Promise<boolean> {
      const lockState = await readDispatchLock(lockPath);
      return lockState.exists && lockState.alive;
    },

    async health(): Promise<HealthOutcome> {
      return runner.health();
    },

    async build(params: {
      base: string;
      diffPath: string;
      expectedDiffSha256: string;
    }): Promise<BuildDispatchOutcome> {
      return runner.build(params);
    },

    async status(jobIdRaw: string): Promise<JobStatusResult> {
      const jobId = validateJobId(jobIdRaw);
      const key = jobIdCanonicalKey(jobId);
      const lockState = await readDispatchLock(lockPath);
      const activeForJob =
        lockState.exists && lockState.alive && lockState.lock?.jobId === jobId;

      const intentFile = await readValidatedIntent(key, jobId);
      if (!intentFile) {
        return {
          state: 'not_found',
          jobId,
          activeDispatcher: activeForJob,
        };
      }
      const complete = await readValidatedCompletion(key, intentFile.intent);
      if (complete) {
        return {
          state: 'completed',
          jobId,
          activeDispatcher: activeForJob,
          intent: complete.intent,
          record: complete.record,
          completedAt: complete.completedAt,
        };
      }
      const uncertainty = await readUncertainty(key);
      return {
        state: 'unresolved',
        jobId,
        activeDispatcher: activeForJob,
        activePid: activeForJob ? (lockState.lock?.pid ?? null) : null,
        staleLockPid:
          lockState.exists && !lockState.alive ? (lockState.lock?.pid ?? null) : null,
        intent: intentFile.intent,
        uncertainty,
      };
    },

    async run(params: {
      jobId: string;
      image: RunImageSelection;
      expectedName: string;
      built?: {
        buildId: string;
        base: string;
        diffSha256: string;
        imagePath: string;
        admittedSha256: string;
      };
    }): Promise<JobRunResult> {
      const jobId = validateJobId(params.jobId);
      const key = jobIdCanonicalKey(jobId);
      const admitted =
        params.image === 'built'
          ? await (() => {
              if (!params.built) {
                throw Error('Built image run requires build admission metadata');
              }
              return admitBuiltImage({
                buildId: params.built.buildId,
                base: params.built.base,
                diffSha256: params.built.diffSha256,
                imagePath: params.built.imagePath,
                expectedSha256: params.built.admittedSha256,
              });
            })()
          : await admitImage(params.image, runnerConfig.profile.source);
      const intent = createIntent({
        jobId,
        expectedName: params.expectedName,
        image: params.image,
        source: runnerConfig.profile.source,
        profile: runnerConfig.profile,
        admittedSha256: admitted.admittedSha256,
        imagePath: admitted.imagePath,
        ...(admitted.build ? { build: admitted.build } : {}),
      });

      // Fast path: check completed / conflicting / unresolved job before taking the dispatch lock.
      const existingIntent = await readValidatedIntent(key, jobId);
      if (existingIntent) {
        if (!intentsEqual(existingIntent.intent, intent)) {
          throw Error(`Job ID conflict: ${jobId} already exists with a different request`);
        }
        const existingComplete = await readValidatedCompletion(key, existingIntent.intent);
        if (existingComplete) {
          return {
            state: 'completed',
            replayed: true,
            intent: existingComplete.intent,
            record: existingComplete.record,
          };
        }
        const lockNow = await readDispatchLock(lockPath);
        if (lockNow.exists && lockNow.alive && lockNow.lock?.jobId === jobId) {
          return {
            state: 'busy',
            jobId,
            reason: `Bench busy: active dispatcher pid=${lockNow.lock.pid} running job=${jobId}`,
          };
        }
        throw Error(`Unresolved job ${jobId}: run reconcile --job ${jobId} before retrying`);
      }

      // Persist/verify writable store and check active dispatcher before locking.
      await ensureStoreDirs(storeDir);

      const lockBefore = await readDispatchLock(lockPath);
      if (lockBefore.exists && lockBefore.alive) {
        return {
          state: 'busy',
          jobId,
          reason: `Bench busy: active dispatcher pid=${lockBefore.lock?.pid} running job=${lockBefore.lock?.jobId}`,
        };
      }

      const lockAttempt = await acquireDispatchLock(jobId, false);
      if (!lockAttempt.acquired) {
        if (lockAttempt.kind === 'stale') {
          throw Error(lockAttempt.reason);
        }
        return {
          state: 'busy',
          jobId,
          reason: lockAttempt.reason,
        };
      }

      try {
        // Re-check under the lock in case another process created this job before we locked.
        const raceIntent = await readValidatedIntent(key, jobId);
        if (raceIntent) {
          if (!intentsEqual(raceIntent.intent, intent)) {
            throw Error(`Job ID conflict: ${jobId} already exists with a different request`);
          }
          const raceComplete = await readValidatedCompletion(key, raceIntent.intent);
          if (raceComplete) {
            return {
              state: 'completed',
              replayed: true,
              intent: raceComplete.intent,
              record: raceComplete.record,
            };
          }
          throw Error(`Unresolved job ${jobId}: run reconcile --job ${jobId}`);
        }

        const lockUnresolved = await findUnresolvedJobs();
        if (lockUnresolved.length > 0) {
          throw Error(
            `Unresolved job(s) ${lockUnresolved.join(', ')} block new dispatch; reconcile first`,
          );
        }

        const intentPayload: PersistedIntentFile = {
          version: 1,
          intent,
          createdAt: new Date().toISOString(),
        };
        await durableCreate(intentPathFor(key), intentPayload);

        return await executeAndPersist(key, intent, false);
      } finally {
        await releaseDispatchLock();
      }
    },

    async reconcile(jobIdRaw: string): Promise<JobRunResult> {
      const jobId = validateJobId(jobIdRaw);
      const key = jobIdCanonicalKey(jobId);

      await ensureStoreDirs(storeDir);

      const existingIntent = await readValidatedIntent(key, jobId);
      if (!existingIntent) {
        const uncertainty = await readUncertainty(key);
        if (!uncertainty && (await clearStaleLockIfMatching(jobId))) {
          return {
            state: 'failed',
            jobId,
            reason: 'Cleared stale pre-intent dispatcher lock; no run occurred',
          };
        }
        throw Error(`Cannot reconcile unknown job ${jobId}: no persisted intent found`);
      }
      if (
        existingIntent.intent.expectedSource !== runnerConfig.profile.source ||
        existingIntent.intent.benchId !== runnerConfig.profile.benchId
      ) {
        throw Error(
          `Intent profile ${existingIntent.intent.expectedSource}/${existingIntent.intent.benchId} does not match configured runner ${runnerConfig.profile.source}/${runnerConfig.profile.benchId}`,
        );
      }

      const existingComplete = await readValidatedCompletion(key, existingIntent.intent);
      if (existingComplete) {
        await clearStaleLockIfMatching(jobId);
        return {
          state: 'completed',
          replayed: true,
          intent: existingComplete.intent,
          record: existingComplete.record,
        };
      }

      const lockAttempt = await acquireDispatchLock(jobId, true);
      if (!lockAttempt.acquired) {
        return {
          state: 'busy',
          jobId,
          reason: lockAttempt.reason,
        };
      }

      try {
        const recheckComplete = await readValidatedCompletion(key, existingIntent.intent);
        if (recheckComplete) {
          return {
            state: 'completed',
            replayed: true,
            intent: recheckComplete.intent,
            record: recheckComplete.record,
          };
        }
        return await executeAndPersist(key, existingIntent.intent, true);
      } finally {
        await releaseDispatchLock();
      }
    },
  };
}
