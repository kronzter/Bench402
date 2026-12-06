import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { isAddress, zeroAddress, type Address, type Hex } from 'viem';
import {
  PINNED_EXAMPLE_BASE,
  REPO_ROOT,
  admitBuiltImage,
  admitImage,
  generateJobId,
  jobIdCanonicalKey,
  validateJobId,
  type BenchFailRecord,
  type BenchInfraErrorRecord,
  type BenchPassRecord,
  type BenchSource,
  type BuiltBuildRef,
  type RunImageSelection,
} from './bench-record.ts';
import type { createBenchJobService } from './bench-jobs.ts';
import {
  BLE_ADV_AMOUNT,
  BLE_ADV_EXPECTED_NAME,
  BLE_ADV_PARAMS_HASH,
  BLE_ADV_RECIPE,
  BLE_ADV_RECIPE_ID,
  DEFAULT_PAYMENT_WAIT_SECONDS,
  DEFAULT_QUOTE_TTL_SECONDS,
  build402Envelope,
  buildBleAdvQuote,
  decodePaymentHeader,
  hashJobId,
  type X402QuoteEnvelope,
} from './runs-protocol.ts';
import {
  checkGuardTx,
  decodeGuardEvents,
  guardRead,
  verifyGuardTx,
  verifyNetwork,
  type DecodedGuardEvent,
} from './signet.ts';
import type { EVMReceipt, TachiClient } from '@tachibtc/tachi-sdk-ts';
import { durableCreate, syncDir } from './operations.ts';
export const BASE_HEALTH = Object.freeze({
  service: 'bench402',
  benchId: 'bench402-01',
  recipe: 'ble.adv',
  hardwareDispatchAvailable: false,
});

export interface LabChainVerifier {
  getChainTime(): Promise<bigint>;
  getSession(sessionId: bigint): Promise<{
    buyer: Address;
    available: bigint;
    expiresAt: bigint;
    runCount: number;
    liveReservations: number;
    closed: boolean;
  }>;
  getRun(runId: bigint): Promise<{
    sessionId: bigint;
    leaseDeadline: bigint;
    status: number;
  }>;
  verifyReserveTransaction(params: {
    hash: string;
    guard: Address;
    expectedBuyer: Address;
  }): Promise<{
    hash: string;
    state: string;
    receipt: EVMReceipt & { from?: string; to?: string };
  }>;
}

export function createSignetLabChainVerifier(
  c: Pick<TachiClient, 'getNodeInfo' | 'evmCall' | 'getTransaction' | 'getEvmReceipt'>,
  guard: Address,
): LabChainVerifier {
  return {
    async getChainTime() {
      await verifyNetwork(c);
      const info = await c.getNodeInfo();
      if (typeof info.latest_block_time !== 'number' || !Number.isFinite(info.latest_block_time) || info.latest_block_time <= 0) {
        throw Error('Signet latest_block_time unavailable');
      }
      return BigInt(info.latest_block_time);
    },
    async getSession(sessionId: bigint) {
      await verifyNetwork(c);
      const res = await guardRead(c, guard, 'sessions', [sessionId]) as readonly [Address, bigint, bigint, number, number, boolean];
      return {
        buyer: res[0],
        available: BigInt(res[1]),
        expiresAt: BigInt(res[2]),
        runCount: Number(res[3]),
        liveReservations: Number(res[4]),
        closed: Boolean(res[5]),
      };
    },
    async getRun(runId: bigint) {
      await verifyNetwork(c);
      const res = await guardRead(c, guard, 'runs', [runId]) as readonly [bigint, bigint, number];
      return {
        sessionId: BigInt(res[0]),
        leaseDeadline: BigInt(res[1]),
        status: Number(res[2]),
      };
    },
    async verifyReserveTransaction(params) {
      const verified = await verifyGuardTx(c, {
        hash: params.hash,
        contract: params.guard,
        sender: params.expectedBuyer,
      });
      return {
        hash: verified.hash,
        state: verified.state,
        receipt: verified.receipt,
      };
    },
  };
}

export interface PersistedBuildRecord {
  version: 1;
  buildId: string;
  base: string;
  diffSha256: string;
  status: 'ADMITTED' | 'REJECTED';
  imageSha256?: string;
  imagePath?: string;
  reason?: { code: string; detail: string };
  createdAt: string;
}

export interface SanitizedBuildRecord {
  buildId: string;
  base: string;
  diffSha256: string;
  status: 'ADMITTED' | 'REJECTED';
  imageSha256?: string;
  reason?: { code: string; detail: string };
  createdAt: string;
}

export interface PersistedServerQuote {
  version: 1;
  jobId: string;
  jobIdHash: Hex;
  source: BenchSource;
  image: RunImageSelection;
  build?: BuiltBuildRef;
  expectedName: string;
  admittedSha256: string;
  buyer: Address;
  sessionId: string;
  quoteId: Hex;
  quoteHash: Hex;
  expiresAt: string;
  payee: Address;
  token: Address;
  guard: Address;
  chainId: string;
  envelope: X402QuoteEnvelope;
  createdAt: string;
}

export interface PersistedReservationBinding {
  version: 1;
  jobId: string;
  jobIdHash: Hex;
  quoteHash: Hex;
  runId: string;
  sessionId: string;
  buyer: Address;
  reserveTx: string;
  firmwareHash: Hex;
  paramsHash: Hex;
  amount: string;
  payee: Address;
  leaseDeadline: string;
  verifiedAt: string;
}

interface QuoteSlotFile {
  version: 1;
  jobId: string;
  expiresAt: string;
  createdAt: string;
}

export interface PersistedDispatchFailure {
  version: 1;
  jobId: string;
  state: 'busy' | 'rejected' | 'failed' | 'error';
  code: string;
  detail: string;
  recordedAt: string;
}

export interface LabRunsConfig {
  chainId: bigint;
  token: Address;
  guard: Address;
  payee: Address;
  publicOrigin: string;
  source: BenchSource;
  pinnedBase?: string;
  quoteTtlSeconds?: number;
  minRemainingLeaseSeconds?: number;
}

async function durableWriteReplace(filePath: string, data: unknown): Promise<void> {
  const dir = dirname(filePath);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const serialized = JSON.stringify(data, null, 2) + '\n';
  const temp = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  const file = await open(temp, 'wx', 0o600);
  try {
    try {
      await file.writeFile(serialized);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temp, filePath);
    await syncDir(dir);
  } catch (err) {
    await unlink(temp).catch(() => {});
    throw err;
  }
}

async function readJsonOrNull<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

function normalizeTxHash(hash: string): string {
  return hash.replace(/^0x/i, '').toLowerCase();
}

function txHashKey(hash: string): string {
  return createHash('sha256').update(normalizeTxHash(hash)).digest('hex');
}

const ALLOWED_BUILD_REL_PATH = 'firmware/example/main/ble_adv.c';
const MAX_DIFF_BYTES = 64 * 1024;
const MAX_DIFF_CHANGED_LINES = 40;

function sanitizeBuildDetail(detail: string, extraPaths: string[]): string {
  let out = detail;
  for (const p of extraPaths) {
    if (!p) continue;
    out = out.split(p).join('[redacted-path]');
    out = out.split(p.replaceAll('\\', '/')).join('[redacted-path]');
  }
  out = out.replace(/[A-Za-z]:[\\/][^\s'"]+/g, '[redacted-path]');
  out = out.replace(/\/(?:Users|home|tmp|var|mnt)\/[^\s'"]+/g, '[redacted-path]');
  return out;
}

function validateBoundedRootDiff(diff: string): string | null {
  if (Buffer.byteLength(diff, 'utf8') > MAX_DIFF_BYTES) {
    return `diff is larger than ${MAX_DIFF_BYTES} bytes`;
  }
  if (diff.includes('\r')) {
    return 'CRLF line endings are not accepted; send the diff with LF line endings';
  }
  if (!diff.trim()) return null;
  const lines = diff.split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  let hunks = 0;
  let changed = 0;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (
      line === `diff --git a/${ALLOWED_BUILD_REL_PATH} b/${ALLOWED_BUILD_REL_PATH}` ||
      line === `--- a/${ALLOWED_BUILD_REL_PATH}` ||
      line === `+++ b/${ALLOWED_BUILD_REL_PATH}` ||
      line === '\\ No newline at end of file' ||
      /^index [0-9a-f]{7,64}\.\.[0-9a-f]{7,64}(?: 100644)?$/.test(line)
    ) {
      i += 1;
      continue;
    }
    if (line.startsWith('diff --git ') || line.startsWith('--- ') || line.startsWith('+++ ')) {
      return `only ${ALLOWED_BUILD_REL_PATH} may change`;
    }
    const hunkMatch = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
    if (hunkMatch) {
      hunks += 1;
      let oldLeft = hunkMatch[1] ? Number(hunkMatch[1]) : 1;
      let newLeft = hunkMatch[2] ? Number(hunkMatch[2]) : 1;
      while (oldLeft > 0 || newLeft > 0) {
        i += 1;
        if (i >= lines.length) return 'unified diff hunk is truncated';
        const body = lines[i];
        if (body.startsWith('\\')) continue;
        const tag = body.slice(0, 1);
        if (tag === ' ' || body === '') {
          oldLeft -= 1;
          newLeft -= 1;
        } else if (tag === '-') {
          oldLeft -= 1;
          changed += 1;
        } else if (tag === '+') {
          newLeft -= 1;
          changed += 1;
        } else {
          return 'unified diff hunk is malformed';
        }
      }
      i += 1;
      continue;
    }
    return `line not allowed in a controlled repair diff`;
  }
  if (hunks === 0) return 'not a unified diff (no @@ hunks)';
  if (changed > MAX_DIFF_CHANGED_LINES) {
    return `${changed} changed lines; at most ${MAX_DIFF_CHANGED_LINES} are allowed`;
  }
  return null;
}

function sanitizeBuildRecord(rec: PersistedBuildRecord): SanitizedBuildRecord {
  return {
    buildId: rec.buildId,
    base: rec.base,
    diffSha256: rec.diffSha256,
    status: rec.status,
    ...(rec.imageSha256 ? { imageSha256: rec.imageSha256 } : {}),
    ...(rec.reason ? { reason: rec.reason } : {}),
    createdAt: rec.createdAt,
  };
}

export function createLabRunsService(options: {
  storeDir: string;
  benchJobs: ReturnType<typeof createBenchJobService>;
  chain: LabChainVerifier;
  config: LabRunsConfig;
}) {
  const storeDir = resolve(options.storeDir);
  const quotesDir = join(storeDir, 'quotes');
  const reservationsDir = join(storeDir, 'reservations');
  const runIdsDir = join(storeDir, 'run-ids');
  const txHashesDir = join(storeDir, 'tx-hashes');
  const settlementsDir = join(storeDir, 'settlements');
  const dispatchFailuresDir = join(storeDir, 'dispatch-failures');
  const buildsDir = join(storeDir, 'builds');
  const buildIdsDir = join(storeDir, 'build-ids');
  const slotPath = join(storeDir, 'quote-slot.json');
  const pinnedBase = (options.config.pinnedBase ?? PINNED_EXAMPLE_BASE).toLowerCase();
  const quoteTtl = BigInt(options.config.quoteTtlSeconds ?? DEFAULT_QUOTE_TTL_SECONDS);
  const minLeaseRemaining = BigInt(options.config.minRemainingLeaseSeconds ?? 120);
  const resource = new URL('/runs', options.config.publicOrigin).toString();

  let mutexChain: Promise<void> = Promise.resolve();
  function withMutex<T>(fn: () => Promise<T>): Promise<T> {
    const next = mutexChain.then(fn, fn);
    mutexChain = next.then(() => undefined, () => undefined);
    return next;
  }

  let buildMutexChain: Promise<void> = Promise.resolve();
  function withBuildMutex<T>(fn: () => Promise<T>): Promise<T> {
    const next = buildMutexChain.then(fn, fn);
    buildMutexChain = next.then(() => undefined, () => undefined);
    return next;
  }

  const inFlightJobs = new Map<string, Promise<unknown>>();

  async function ensureDirs() {
    await Promise.all([
      mkdir(quotesDir, { recursive: true, mode: 0o700 }),
      mkdir(reservationsDir, { recursive: true, mode: 0o700 }),
      mkdir(runIdsDir, { recursive: true, mode: 0o700 }),
      mkdir(txHashesDir, { recursive: true, mode: 0o700 }),
      mkdir(settlementsDir, { recursive: true, mode: 0o700 }),
      mkdir(dispatchFailuresDir, { recursive: true, mode: 0o700 }),
      mkdir(buildsDir, { recursive: true, mode: 0o700 }),
      mkdir(buildIdsDir, { recursive: true, mode: 0o700 }),
    ]);
  }

  async function readBuildById(buildIdRaw: string): Promise<PersistedBuildRecord | null> {
    const buildId = validateJobId(buildIdRaw);
    const ref = await readJsonOrNull<{ buildKey: string }>(join(buildIdsDir, `${buildId}.json`));
    if (!ref) return null;
    return readJsonOrNull<PersistedBuildRecord>(join(buildsDir, `${ref.buildKey}.json`));
  }

  function sanitizePublicRun(
    jobId: string,
    quote: PersistedServerQuote | null,
    reservation: PersistedReservationBinding | null,
    jobStatus: Awaited<ReturnType<typeof options.benchJobs.status>>,
    envelope: Record<string, unknown> | null = null,
    dispatchFailure: PersistedDispatchFailure | null = null,
  ) {
    let status: 'quoted' | 'running' | 'completed' | 'unresolved';
    if (envelope || jobStatus.state === 'completed') status = 'completed';
    else if ((jobStatus.state === 'unresolved' || dispatchFailure) && !jobStatus.activeDispatcher && !inFlightJobs.has(jobIdCanonicalKey(jobId))) status = 'unresolved';
    else if (reservation || jobStatus.activeDispatcher || inFlightJobs.has(jobIdCanonicalKey(jobId))) status = 'running';
    else status = 'quoted';

    return {
      jobId,
      status,
      ...(quote
        ? {
            quote: {
              jobId: quote.jobId,
              jobIdHash: quote.jobIdHash,
              source: quote.source,
              image: quote.image,
              ...(quote.build ? { build: quote.build } : {}),
              expectedName: quote.expectedName,
              admittedSha256: quote.admittedSha256,
              buyer: quote.buyer,
              sessionId: quote.sessionId,
              quoteHash: quote.quoteHash,
              expiresAt: quote.expiresAt,
              payee: quote.payee,
              token: quote.token,
              guard: quote.guard,
              amount: BLE_ADV_AMOUNT.toString(),
            },
          }
        : {}),
      ...(reservation
        ? {
            reservation: {
              runId: reservation.runId,
              sessionId: reservation.sessionId,
              reserveTx: reservation.reserveTx,
              quoteHash: reservation.quoteHash,
              leaseDeadline: reservation.leaseDeadline,
              verifiedAt: reservation.verifiedAt,
            },
          }
        : {}),
      ...(jobStatus.state === 'completed'
        ? {
            outcome: jobStatus.record.outcome,
            finding: jobStatus.record.finding,
            record: jobStatus.record as BenchPassRecord | BenchFailRecord | BenchInfraErrorRecord,
            completedAt: jobStatus.completedAt,
          }
        : {}),
      ...(status === 'unresolved'
        ? {
            uncertainty: jobStatus.state === 'unresolved' && jobStatus.uncertainty
              ? { reason: jobStatus.uncertainty.reason, recordedAt: jobStatus.uncertainty.recordedAt }
              : dispatchFailure
                ? { reason: dispatchFailure.detail, recordedAt: dispatchFailure.recordedAt }
                : { reason: 'Job execution unresolved; pending reconciliation' },
          }
        : {}),
      ...(envelope ? { settlement: envelope } : {}),
    };
  }

  async function handleBuildRequest(body: Record<string, unknown>): Promise<{ status: number; body: unknown }> {
    const baseRaw = body.base;
    const diffRaw = body.diff;
    if (typeof baseRaw !== 'string' || !/^[0-9a-f]{40}$/.test(baseRaw)) {
      return { status: 400, body: { error: 'base must be a 40-character lowercase commit hash' } };
    }
    if (typeof diffRaw !== 'string') {
      return { status: 400, body: { error: 'diff must be a UTF-8 string' } };
    }
    const diffSha256 = createHash('sha256').update(Buffer.from(diffRaw, 'utf8')).digest('hex');
    const buildId = `build-${baseRaw.slice(0, 12)}-${diffSha256.slice(0, 16)}`;

    if (baseRaw !== pinnedBase) {
      return {
        status: 422,
        body: {
          buildId,
          base: baseRaw,
          diffSha256,
          status: 'REJECTED',
          reason: { code: 'BASE_NOT_PINNED', detail: `Build against the lab's pinned base commit ${pinnedBase}.` },
        },
      };
    }

    const policyErr = validateBoundedRootDiff(diffRaw);
    if (policyErr) {
      return {
        status: 422,
        body: {
          buildId,
          base: baseRaw,
          diffSha256,
          status: 'REJECTED',
          reason: { code: 'DIFF_POLICY', detail: policyErr },
        },
      };
    }

    return withBuildMutex(async () => {
      await ensureDirs();
      const buildKey = `${baseRaw}-${diffSha256}`;
      const recordPath = join(buildsDir, `${buildKey}.json`);
      const cached = await readJsonOrNull<PersistedBuildRecord>(recordPath);
      if (cached) {
        if (cached.status === 'REJECTED') {
          return { status: 422, body: sanitizeBuildRecord(cached) };
        }
        if (cached.status === 'ADMITTED' && cached.imageSha256 && cached.imagePath) {
          try {
            await admitBuiltImage({
              buildId: cached.buildId,
              base: cached.base,
              diffSha256: cached.diffSha256,
              imagePath: cached.imagePath,
              expectedSha256: cached.imageSha256,
            });
            return { status: 200, body: sanitizeBuildRecord(cached) };
          } catch {
            // Artifact missing or changed on disk; invalidate cache and rebuild
            await unlink(recordPath).catch(() => {});
          }
        }
      }

      const patchPath = join(buildsDir, `${buildKey}.patch`);
      const tempPatch = `${patchPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
      const fh = await open(tempPatch, 'wx', 0o600);
      try {
        try {
          await fh.writeFile(Buffer.from(diffRaw, 'utf8'));
          await fh.sync();
        } finally {
          await fh.close();
        }
        await rename(tempPatch, patchPath);
        await syncDir(buildsDir);
      } catch (err) {
        await unlink(tempPatch).catch(() => {});
        throw err;
      }

      const outcome = await options.benchJobs.build({
        base: baseRaw,
        diffPath: patchPath,
        expectedDiffSha256: diffSha256,
      });

      if (outcome.kind === 'unavailable') {
        return {
          status: 503,
          body: {
            buildId,
            base: baseRaw,
            diffSha256,
            status: 'UNAVAILABLE',
            reason: {
              code: outcome.record.reason.code,
              detail: sanitizeBuildDetail(outcome.record.reason.detail, [REPO_ROOT, storeDir]),
            },
          },
        };
      }

      if (outcome.kind === 'rejected') {
        const persisted: PersistedBuildRecord = {
          version: 1,
          buildId,
          base: baseRaw,
          diffSha256,
          status: 'REJECTED',
          reason: {
            code: outcome.record.reason.code,
            detail: sanitizeBuildDetail(outcome.record.reason.detail, [REPO_ROOT, storeDir]),
          },
          createdAt: new Date().toISOString(),
        };
        await durableWriteReplace(recordPath, persisted);
        await durableWriteReplace(join(buildIdsDir, `${buildId}.json`), { buildKey });
        return { status: 422, body: sanitizeBuildRecord(persisted) };
      }

      try {
        await admitBuiltImage({
          buildId,
          base: baseRaw,
          diffSha256,
          imagePath: outcome.record.imagePath,
          expectedSha256: outcome.record.imageSha256,
        });
      } catch {
        return {
          status: 503,
          body: {
            buildId,
            base: baseRaw,
            diffSha256,
            status: 'UNAVAILABLE',
            reason: { code: 'LAB_INTERNAL', detail: 'Admitted build artifact missing or unreadable after build.' },
          },
        };
      }

      const persisted: PersistedBuildRecord = {
        version: 1,
        buildId,
        base: baseRaw,
        diffSha256,
        status: 'ADMITTED',
        imageSha256: outcome.record.imageSha256,
        imagePath: outcome.record.imagePath,
        createdAt: new Date().toISOString(),
      };
      await durableWriteReplace(recordPath, persisted);
      await durableWriteReplace(join(buildIdsDir, `${buildId}.json`), { buildKey });
      return { status: 200, body: sanitizeBuildRecord(persisted) };
    });
  }

  async function handleQuoteRequest(body: Record<string, unknown>): Promise<{ status: number; body: unknown }> {
    const buyerRaw = body.buyer;
    const sessionRaw = body.sessionId;
    const imageRaw = body.image;
    const recipeRaw = body.recipe ?? BLE_ADV_RECIPE;
    const expectedNameRaw = body.expectedName ?? BLE_ADV_EXPECTED_NAME;
    const suppliedSha = body.firmwareSha256 ?? body.firmwareHash;
    if (body.simulationOnly !== undefined && typeof body.simulationOnly !== 'boolean') {
      return { status: 400, body: { error: 'simulationOnly must be a boolean' } };
    }
    const simulationOnly = body.simulationOnly === true;

    if ('imagePath' in body || 'imageBytes' in body || 'binary' in body || 'firmwareBytes' in body) {
      return { status: 400, body: { error: 'Opaque image inputs are not accepted; supply buggy, fixed, or an admitted buildId' } };
    }

    if (typeof buyerRaw !== 'string' || !isAddress(buyerRaw) || buyerRaw === zeroAddress) {
      return { status: 400, body: { error: 'Invalid buyer address' } };
    }
    if (sessionRaw === undefined || !/^[1-9]\d*$/.test(String(sessionRaw))) {
      return { status: 400, body: { error: 'Invalid sessionId: require positive integer' } };
    }
    if (recipeRaw !== BLE_ADV_RECIPE) {
      return { status: 400, body: { error: 'Unsupported recipe: only ble.adv is admitted' } };
    }
    if (expectedNameRaw !== BLE_ADV_EXPECTED_NAME) {
      return { status: 400, body: { error: 'Unsupported expectedName: M3 recipe requires LabSensor' } };
    }
    if (imageRaw !== 'buggy' && imageRaw !== 'fixed' && imageRaw !== 'built') {
      return { status: 400, body: { error: 'Unsupported image: only buggy, fixed, and built are admitted' } };
    }

    let jobId: string;
    try {
      if (body.jobId !== undefined) {
        if (typeof body.jobId !== 'string') throw Error('jobId must be a string');
        const validated = validateJobId(body.jobId);
        if (validated !== validated.toLowerCase()) {
          throw Error('jobId must be lowercase');
        }
        jobId = validated;
      } else {
        jobId = generateJobId().replace('p2-m2-', 'p2-m4-');
      }
    } catch (err) {
      return { status: 400, body: { error: (err as Error).message } };
    }

    let admittedSha256: string;
    let builtRef: BuiltBuildRef | undefined;
    if (imageRaw === 'built') {
      if (typeof body.buildId !== 'string' || !body.buildId) {
        return { status: 400, body: { error: 'Built image quote requires buildId from POST /builds' } };
      }
      let buildRec: PersistedBuildRecord | null;
      try {
        buildRec = await readBuildById(body.buildId);
      } catch (err) {
        return { status: 400, body: { error: (err as Error).message } };
      }
      if (!buildRec || buildRec.status !== 'ADMITTED' || !buildRec.imageSha256 || !buildRec.imagePath) {
        return { status: 409, body: { error: `Unknown or non-admitted buildId ${body.buildId}` } };
      }
      if (buildRec.base !== pinnedBase) {
        return { status: 409, body: { error: `Build base ${buildRec.base} is no longer pinned (${pinnedBase})` } };
      }
      if (body.base !== undefined && body.base !== buildRec.base) {
        return { status: 400, body: { error: 'base disagrees with build record' } };
      }
      if (body.diffSha256 !== undefined && body.diffSha256 !== buildRec.diffSha256) {
        return { status: 400, body: { error: 'diffSha256 disagrees with build record' } };
      }
      try {
        const verified = await admitBuiltImage({
          buildId: buildRec.buildId,
          base: buildRec.base,
          diffSha256: buildRec.diffSha256,
          imagePath: buildRec.imagePath,
          expectedSha256: buildRec.imageSha256,
        });
        admittedSha256 = verified.admittedSha256;
        builtRef = verified.build;
      } catch {
        return { status: 409, body: { error: 'Built firmware artifact missing or changed on disk; re-run build precheck' } };
      }
    } else {
      const admitted = await admitImage(imageRaw, options.config.source);
      admittedSha256 = admitted.admittedSha256;
    }

    if (suppliedSha !== undefined) {
      if (typeof suppliedSha !== 'string') {
        return { status: 400, body: { error: 'firmwareSha256 must be a hex string' } };
      }
      const cleanSupplied = suppliedSha.toLowerCase().replace(/^0x/, '');
      if (cleanSupplied !== admittedSha256) {
        return { status: 400, body: { error: `Stale or mismatched firmware digest: expected ${admittedSha256}` } };
      }
    }

    if (!simulationOnly) {
      if (await options.benchJobs.isDispatchActive?.()) {
        return {
          status: 503,
          body: { error: 'Bench is BUSY' },
        };
      }
      const healthOutcome = await options.benchJobs.health();
      if (healthOutcome.kind !== 'ok' || healthOutcome.status !== 'READY') {
        return {
          status: 503,
          body: {
            error: healthOutcome.kind === 'ok' ? `Bench is ${healthOutcome.status}` : healthOutcome.reason,
          },
        };
      }
    }

    const sessionId = BigInt(String(sessionRaw));
    const buyer = buyerRaw as Address;
    const chainTime = await options.chain.getChainTime();
    const session = await options.chain.getSession(sessionId);
    if (session.buyer.toLowerCase() !== buyer.toLowerCase()) {
      return { status: 400, body: { error: 'Session buyer mismatch' } };
    }
    if (session.closed) {
      return { status: 409, body: { error: 'Session is already closed' } };
    }
    if (chainTime >= session.expiresAt) {
      return { status: 409, body: { error: 'Session is expired' } };
    }
    if (simulationOnly) {
      if (session.runCount < 2 || session.available < BLE_ADV_AMOUNT) {
        return { status: 409, body: { error: 'Simulation quote requires an open unexpired session at run cap with >= 20000 available' } };
      }
      const quoteId = (`0x${randomBytes(32).toString('hex')}`) as Hex;
      const expiresAt = chainTime + quoteTtl;
      const built = buildBleAdvQuote({
        chainId: options.config.chainId,
        guard: options.config.guard,
        quoteId,
        sessionId,
        buyer,
        jobId,
        firmwareSha256: admittedSha256,
        expiresAt,
        payee: options.config.payee,
      });
      const envelope = build402Envelope({
        source: options.config.source,
        resource,
        token: options.config.token,
        guard: options.config.guard,
        chainId: options.config.chainId,
        jobId,
        firmwareSha256: admittedSha256,
        quote: built.quote,
        quoteHash: built.quoteHash,
        maxTimeoutSeconds: Number(quoteTtl),
      });
      return { status: 402, body: envelope };
    }
    if (session.runCount >= 2 || session.available < BLE_ADV_AMOUNT) {
      return { status: 409, body: { error: 'Session run cap or budget exhausted' } };
    }

    return withMutex(async () => {
      await ensureDirs();
      const key = jobIdCanonicalKey(jobId);
      const quotePath = join(quotesDir, `${key}.json`);
      const existingQuote = await readJsonOrNull<PersistedServerQuote>(quotePath);
      if (existingQuote) {
        const sameTerms =
          existingQuote.buyer.toLowerCase() === buyer.toLowerCase() &&
          existingQuote.sessionId === sessionId.toString() &&
          existingQuote.image === imageRaw &&
          existingQuote.build?.buildId === builtRef?.buildId &&
          existingQuote.expectedName === BLE_ADV_EXPECTED_NAME &&
          existingQuote.admittedSha256 === admittedSha256;
        if (!sameTerms) {
          return { status: 409, body: { error: `Job ID ${jobId} already quoted with different terms` } };
        }
        if (BigInt(existingQuote.expiresAt) > chainTime) {
          return { status: 402, body: existingQuote.envelope };
        }
        return { status: 409, body: { error: `Quote for job ${jobId} expired` } };
      }

      const activeSlot = await readJsonOrNull<QuoteSlotFile>(slotPath);
      if (activeSlot) {
        const slotKey = jobIdCanonicalKey(activeSlot.jobId);
        const slotRes = await readJsonOrNull<PersistedReservationBinding>(join(reservationsDir, `${slotKey}.json`));
        const slotJobStatus = await options.benchJobs.status(activeSlot.jobId);
        const slotSettlement = await readJsonOrNull<Record<string, unknown>>(join(settlementsDir, `${slotKey}.json`));
        const slotReleased = slotJobStatus.state === 'completed' || slotSettlement !== null;
        if (!slotReleased && (slotRes !== null || chainTime < BigInt(activeSlot.expiresAt))) {
          return {
            status: 409,
            body: {
              error: `Bench quote slot held by ${activeSlot.jobId} until ${activeSlot.expiresAt}`,
            },
          };
        }
      }

      const quoteId = (`0x${randomBytes(32).toString('hex')}`) as Hex;
      const expiresAt = chainTime + quoteTtl;
      const built = buildBleAdvQuote({
        chainId: options.config.chainId,
        guard: options.config.guard,
        quoteId,
        sessionId,
        buyer,
        jobId,
        firmwareSha256: admittedSha256,
        expiresAt,
        payee: options.config.payee,
      });
      const envelope = build402Envelope({
        source: options.config.source,
        resource,
        token: options.config.token,
        guard: options.config.guard,
        chainId: options.config.chainId,
        jobId,
        firmwareSha256: admittedSha256,
        quote: built.quote,
        quoteHash: built.quoteHash,
        maxTimeoutSeconds: Number(quoteTtl),
      });
      const nowIso = new Date().toISOString();
      const persisted: PersistedServerQuote = {
        version: 1,
        jobId,
        jobIdHash: built.jobIdHash,
        source: options.config.source,
        image: imageRaw,
        ...(builtRef ? { build: builtRef } : {}),
        expectedName: BLE_ADV_EXPECTED_NAME,
        admittedSha256,
        buyer,
        sessionId: sessionId.toString(),
        quoteId,
        quoteHash: built.quoteHash,
        expiresAt: expiresAt.toString(),
        payee: options.config.payee,
        token: options.config.token,
        guard: options.config.guard,
        chainId: options.config.chainId.toString(),
        envelope,
        createdAt: nowIso,
      };
      await durableCreate(quotePath, persisted);
      await durableWriteReplace(slotPath, {
        version: 1,
        jobId,
        expiresAt: expiresAt.toString(),
        createdAt: nowIso,
      } satisfies QuoteSlotFile);

      return { status: 402, body: envelope };
    });
  }

  async function handlePaidRetry(body: Record<string, unknown>, paymentHeader: string): Promise<{ status: number; body: unknown }> {
    let decoded;
    try {
      decoded = decodePaymentHeader(paymentHeader);
    } catch (err) {
      return { status: 400, body: { error: (err as Error).message } };
    }

    const jobIdRaw = typeof body.jobId === 'string' && body.jobId ? body.jobId : decoded.payload.jobId;
    if (jobIdRaw !== decoded.payload.jobId) {
      return { status: 400, body: { error: 'Request jobId disagrees with X-PAYMENT payload.jobId' } };
    }

    let jobId: string;
    try {
      jobId = validateJobId(jobIdRaw);
      if (jobId !== jobId.toLowerCase()) throw Error('jobId must be lowercase');
    } catch (err) {
      return { status: 400, body: { error: (err as Error).message } };
    }

    return withMutex(async () => {
      await ensureDirs();
      const key = jobIdCanonicalKey(jobId);
      const quote = await readJsonOrNull<PersistedServerQuote>(join(quotesDir, `${key}.json`));
      if (!quote) {
        return { status: 404, body: { error: `Unknown quoted job ${jobId}` } };
      }
      if (quote.source !== options.config.source) {
        return { status: 409, body: { error: `Quote source ${quote.source} is invalid for ${options.config.source} dispatch` } };
      }
      if (
        decoded.payload.quoteHash.toLowerCase() !== quote.quoteHash.toLowerCase() ||
        decoded.payload.sessionId !== quote.sessionId
      ) {
        return { status: 409, body: { error: 'Payment proof does not match persisted server quote' } };
      }

      const existingRes = await readJsonOrNull<PersistedReservationBinding>(join(reservationsDir, `${key}.json`));
      if (existingRes) {
        if (
          normalizeTxHash(existingRes.reserveTx) !== normalizeTxHash(decoded.payload.reserveTx) ||
          existingRes.runId !== decoded.payload.runId
        ) {
          return { status: 409, body: { error: 'Job already bound to a different reservation proof' } };
        }
        const [jobStatus, env, dispatchFailure] = await Promise.all([
          options.benchJobs.status(jobId),
          readJsonOrNull<Record<string, unknown>>(join(settlementsDir, `${key}.json`)),
          readJsonOrNull<PersistedDispatchFailure>(join(dispatchFailuresDir, `${key}.json`)),
        ]);
        const pub = sanitizePublicRun(jobId, quote, existingRes, jobStatus, env, dispatchFailure);
        return { status: pub.status === 'completed' || pub.status === 'unresolved' ? 200 : 202, body: pub };
      }

      // Check whether this txHash or runId was already bound to another job
      const existingByTx = await readJsonOrNull<{ jobId: string }>(join(txHashesDir, `${txHashKey(decoded.payload.reserveTx)}.json`));
      if (existingByTx && existingByTx.jobId !== jobId) {
        return { status: 409, body: { error: `Reservation transaction already bound to job ${existingByTx.jobId}` } };
      }
      const existingByRunId = await readJsonOrNull<{ jobId: string }>(join(runIdsDir, `${decoded.payload.runId}.json`));
      if (existingByRunId && existingByRunId.jobId !== jobId) {
        return { status: 409, body: { error: `Run ID ${decoded.payload.runId} already bound to job ${existingByRunId.jobId}` } };
      }

      // Verify committed reservation on chain BEFORE touching the bench
      let verifiedTx;
      try {
        verifiedTx = await options.chain.verifyReserveTransaction({
          hash: decoded.payload.reserveTx,
          guard: options.config.guard,
          expectedBuyer: quote.buyer,
        });
      } catch (err) {
        return { status: 409, body: { error: (err as Error).message } };
      }

      const guardEvents: DecodedGuardEvent[] = decodeGuardEvents(verifiedTx.receipt, options.config.guard);
      const reservedEvent = guardEvents.find(e => e.eventName === 'RunReserved');
      if (!reservedEvent) {
        return { status: 409, body: { error: 'Reservation transaction missing RunReserved event from expected guard' } };
      }

      const args = reservedEvent.args as {
        runId?: bigint;
        sessionId?: bigint;
        buyer?: string;
        quoteHash?: Hex;
        jobId?: Hex;
        firmwareHash?: Hex;
        paramsHash?: Hex;
        amount?: bigint;
        payee?: string;
        leaseDeadline?: bigint;
      };

      const expectedFirmwareHash = `0x${quote.admittedSha256}`;
      if (
        args.runId !== BigInt(decoded.payload.runId) ||
        args.sessionId !== BigInt(quote.sessionId) ||
        args.buyer?.toLowerCase() !== quote.buyer.toLowerCase() ||
        args.quoteHash?.toLowerCase() !== quote.quoteHash.toLowerCase() ||
        args.jobId?.toLowerCase() !== quote.jobIdHash.toLowerCase() ||
        args.firmwareHash?.toLowerCase() !== expectedFirmwareHash.toLowerCase() ||
        args.paramsHash?.toLowerCase() !== BLE_ADV_PARAMS_HASH.toLowerCase() ||
        args.amount !== BLE_ADV_AMOUNT ||
        args.payee?.toLowerCase() !== quote.payee.toLowerCase() ||
        typeof args.leaseDeadline !== 'bigint'
      ) {
        return { status: 409, body: { error: 'RunReserved event fields do not match persisted server quote' } };
      }

      const onChainRun = await options.chain.getRun(args.runId);
      if (
        onChainRun.sessionId !== BigInt(quote.sessionId) ||
        onChainRun.leaseDeadline !== args.leaseDeadline ||
        onChainRun.status !== 1
      ) {
        return { status: 409, body: { error: 'Guard runs(runId) is not in expected active RESERVED state' } };
      }

      const chainTime = await options.chain.getChainTime();
      if (args.leaseDeadline - chainTime < minLeaseRemaining) {
        return { status: 409, body: { error: 'Insufficient remaining lease time to execute hardware job' } };
      }

      // Bind reservation to one durable job BEFORE spawning runner
      const binding: PersistedReservationBinding = {
        version: 1,
        jobId,
        jobIdHash: quote.jobIdHash,
        quoteHash: quote.quoteHash,
        runId: args.runId.toString(),
        sessionId: quote.sessionId,
        buyer: quote.buyer,
        reserveTx: decoded.payload.reserveTx,
        firmwareHash: expectedFirmwareHash as Hex,
        paramsHash: BLE_ADV_PARAMS_HASH,
        amount: BLE_ADV_AMOUNT.toString(),
        payee: quote.payee,
        leaseDeadline: args.leaseDeadline.toString(),
        verifiedAt: new Date().toISOString(),
      };
      await durableCreate(join(runIdsDir, `${binding.runId}.json`), { jobId, reserveTx: binding.reserveTx });
      await durableCreate(join(txHashesDir, `${txHashKey(binding.reserveTx)}.json`), { jobId, runId: binding.runId });
      await durableCreate(join(reservationsDir, `${key}.json`), binding);

      // Verify approved/built file and start runner in background (duplicate retries coalesce cleanly)
      let runBuilt:
        | { buildId: string; base: string; diffSha256: string; imagePath: string; admittedSha256: string }
        | undefined;
      const failurePath = join(dispatchFailuresDir, `${key}.json`);
      const persistDispatchFailure = async (failure: PersistedDispatchFailure) => {
        try {
          await durableCreate(failurePath, failure);
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
        }
      };

      if (quote.image === 'built') {
        const buildRec = quote.build ? await readBuildById(quote.build.buildId) : null;
        if (!buildRec || buildRec.status !== 'ADMITTED' || !buildRec.imagePath || !buildRec.imageSha256) {
          await persistDispatchFailure({
            version: 1,
            jobId,
            state: 'failed',
            code: 'BUILT_ARTIFACT_MISSING',
            detail: 'Built firmware record missing or not admitted after reservation',
            recordedAt: new Date().toISOString(),
          });
          const [currentStatus, dispatchFailure] = await Promise.all([
            options.benchJobs.status(jobId),
            readJsonOrNull<PersistedDispatchFailure>(failurePath),
          ]);
          return { status: 202, body: sanitizePublicRun(jobId, quote, binding, currentStatus, null, dispatchFailure) };
        }
        try {
          await admitBuiltImage({
            buildId: buildRec.buildId,
            base: buildRec.base,
            diffSha256: buildRec.diffSha256,
            imagePath: buildRec.imagePath,
            expectedSha256: quote.admittedSha256,
          });
          runBuilt = {
            buildId: buildRec.buildId,
            base: buildRec.base,
            diffSha256: buildRec.diffSha256,
            imagePath: buildRec.imagePath,
            admittedSha256: quote.admittedSha256,
          };
        } catch (err) {
          await persistDispatchFailure({
            version: 1,
            jobId,
            state: 'failed',
            code: 'BUILT_ARTIFACT_MISSING',
            detail: err instanceof Error ? err.message : 'Built firmware artifact missing or modified after reservation',
            recordedAt: new Date().toISOString(),
          });
          const [currentStatus, dispatchFailure] = await Promise.all([
            options.benchJobs.status(jobId),
            readJsonOrNull<PersistedDispatchFailure>(failurePath),
          ]);
          return { status: 202, body: sanitizePublicRun(jobId, quote, binding, currentStatus, null, dispatchFailure) };
        }
      } else {
        await admitImage(quote.image, options.config.source);
      }

      const runPromise = options.benchJobs
        .run({
          jobId,
          image: quote.image,
          expectedName: quote.expectedName,
          ...(runBuilt ? { built: runBuilt } : {}),
        })
        .then(async outcome => {
          if (outcome.state === 'busy' || outcome.state === 'rejected' || outcome.state === 'failed') {
            await persistDispatchFailure({
              version: 1,
              jobId,
              state: outcome.state,
              code:
                outcome.state === 'busy'
                  ? 'BENCH_BUSY'
                  : outcome.state === 'rejected'
                    ? 'DISPATCH_REJECTED'
                    : 'DISPATCH_FAILED',
              detail:
                outcome.state === 'rejected'
                  ? outcome.diagnostic
                  : outcome.reason,
              recordedAt: new Date().toISOString(),
            });
          }
        })
        .catch(async (err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          console.error(`Bench dispatch error for ${jobId}:`, msg);
          await persistDispatchFailure({
            version: 1,
            jobId,
            state: 'error',
            code: 'DISPATCH_ERROR',
            detail: msg,
            recordedAt: new Date().toISOString(),
          }).catch(() => {});
        })
        .finally(() => {
          inFlightJobs.delete(key);
        });
      inFlightJobs.set(key, runPromise);

      const currentStatus = await options.benchJobs.status(jobId);
      const dispatchFailure = await readJsonOrNull<PersistedDispatchFailure>(failurePath);
      const pub = sanitizePublicRun(jobId, quote, binding, currentStatus, null, dispatchFailure);
      return { status: pub.status === 'completed' || pub.status === 'unresolved' ? 200 : 202, body: pub };
    });
  }

  return {
    storeDir,
    async handlePostBuilds(body: Record<string, unknown>) {
      return handleBuildRequest(body);
    },
    async handleGetBuild(buildIdRaw: string) {
      let rec: PersistedBuildRecord | null;
      try {
        rec = await readBuildById(buildIdRaw);
      } catch (err) {
        return { status: 400, body: { error: (err as Error).message } };
      }
      if (!rec) {
        return { status: 404, body: { error: `Unknown build ${buildIdRaw}` } };
      }
      return { status: rec.status === 'ADMITTED' ? 200 : 422, body: sanitizeBuildRecord(rec) };
    },
    async handlePostRuns(body: Record<string, unknown>, paymentHeader?: string) {
      if (paymentHeader && paymentHeader.trim().length > 0) {
        return handlePaidRetry(body, paymentHeader);
      }
      return handleQuoteRequest(body);
    },
    async handleGetRun(jobIdRaw: string) {
      let jobId: string;
      try {
        jobId = validateJobId(jobIdRaw);
        if (jobId !== jobId.toLowerCase()) throw Error('jobId must be lowercase');
      } catch (err) {
        return { status: 400, body: { error: (err as Error).message } };
      }
      const key = jobIdCanonicalKey(jobId);
      const [quote, reservation, jobStatus, envelope, dispatchFailure] = await Promise.all([
        readJsonOrNull<PersistedServerQuote>(join(quotesDir, `${key}.json`)),
        readJsonOrNull<PersistedReservationBinding>(join(reservationsDir, `${key}.json`)),
        options.benchJobs.status(jobId),
        readJsonOrNull<Record<string, unknown>>(join(settlementsDir, `${key}.json`)),
        readJsonOrNull<PersistedDispatchFailure>(join(dispatchFailuresDir, `${key}.json`)),
      ]);
      if (!quote && !reservation && jobStatus.state === 'not_found') {
        return { status: 404, body: { error: `Unknown job ${jobId}` } };
      }
      return { status: 200, body: sanitizePublicRun(jobId, quote, reservation, jobStatus, envelope, dispatchFailure) };
    },
    async listBoundJobs() {
      let entries: string[];
      try {
        entries = await readdir(reservationsDir);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw err;
      }
      const items: Array<{ jobId: string; runId: string; sessionId: string; settled: boolean }> = [];
      for (const name of entries.sort()) {
        if (!name.endsWith('.json')) continue;
        const binding = await readJsonOrNull<PersistedReservationBinding>(join(reservationsDir, name));
        if (!binding) continue;
        const key = jobIdCanonicalKey(binding.jobId);
        const env = await readJsonOrNull<Record<string, unknown>>(join(settlementsDir, `${key}.json`));
        items.push({
          jobId: binding.jobId,
          runId: binding.runId,
          sessionId: binding.sessionId,
          settled: env !== null,
        });
      }
      return items;
    },
    async readBoundJobRecord(jobIdRaw: string) {
      const jobId = validateJobId(jobIdRaw);
      const key = jobIdCanonicalKey(jobId);
      const [quote, reservation, jobStatus, envelope, dispatchFailure] = await Promise.all([
        readJsonOrNull<PersistedServerQuote>(join(quotesDir, `${key}.json`)),
        readJsonOrNull<PersistedReservationBinding>(join(reservationsDir, `${key}.json`)),
        options.benchJobs.status(jobId),
        readJsonOrNull<Record<string, unknown>>(join(settlementsDir, `${key}.json`)),
        readJsonOrNull<PersistedDispatchFailure>(join(dispatchFailuresDir, `${key}.json`)),
      ]);
      const sanitizedJobStatus =
        jobStatus.state === 'completed'
          ? {
              state: jobStatus.state,
              jobId: jobStatus.jobId,
              activeDispatcher: jobStatus.activeDispatcher,
              completedAt: jobStatus.completedAt,
              record: jobStatus.record,
            }
          : jobStatus.state === 'unresolved'
            ? {
                state: jobStatus.state,
                jobId: jobStatus.jobId,
                activeDispatcher: jobStatus.activeDispatcher,
                uncertainty: jobStatus.uncertainty,
              }
            : jobStatus;
      const buildRecordRaw = quote?.build ? await readBuildById(quote.build.buildId) : null;
      const buildRecord = buildRecordRaw ? sanitizeBuildRecord(buildRecordRaw) : null;
      return { quote, buildRecord, reservation, jobStatus: sanitizedJobStatus, envelope, dispatchFailure };
    },
    async recordSettlementEnvelope(jobIdRaw: string, envelope: Record<string, unknown>) {
      const jobId = validateJobId(jobIdRaw);
      const key = jobIdCanonicalKey(jobId);
      const reservation = await readJsonOrNull<PersistedReservationBinding>(join(reservationsDir, `${key}.json`));
      if (!reservation) {
        return { status: 404, body: { error: `Unknown bound reservation for ${jobId}` } };
      }
      if (
        !envelope ||
        (envelope.kind !== 'settlement' && envelope.kind !== 'refund' && envelope.kind !== 'timeout') ||
        String(envelope.runId) !== reservation.runId ||
        typeof envelope.txHash !== 'string' ||
        !envelope.txHash ||
        'hex' in envelope ||
        'data' in envelope ||
        'pubKey' in envelope
      ) {
        return { status: 400, body: { error: 'Invalid settlement/refund envelope' } };
      }
      await ensureDirs();
      const target = join(settlementsDir, `${key}.json`);
      try {
        await durableCreate(target, envelope);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
        const existing = await readJsonOrNull<Record<string, unknown>>(target);
        if (JSON.stringify(existing) !== JSON.stringify(envelope)) {
          return { status: 409, body: { error: 'Different terminal envelope already recorded for job' } };
        }
      }
      return { status: 200, body: { ok: true, jobId, envelope } };
    },
    async waitForInFlight(jobIdRaw: string) {
      const p = inFlightJobs.get(jobIdCanonicalKey(jobIdRaw));
      if (p) await p;
    },
  };
}

async function readJsonBody(request: IncomingMessage, maxBytes = 64 * 1024): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > maxBytes) throw Error('Request body too large');
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw Error('Expected JSON object body');
  }
  return parsed as Record<string, unknown>;
}

function sendJson(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status);
  response.end(JSON.stringify(body));
}

function isWorkerAuthorized(request: IncomingMessage, expectedToken?: string): boolean {
  if (!expectedToken) return false;
  const auth = request.headers.authorization;
  if (typeof auth !== 'string' || !auth.startsWith('Bearer ')) return false;
  const provided = Buffer.from(auth.slice('Bearer '.length), 'utf8');
  const expected = Buffer.from(expectedToken, 'utf8');
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

export type RunnerHealthStatus = 'READY' | 'BUSY' | 'UNAVAILABLE';
export type PublicAvailabilityStatus = 'Available' | 'Busy' | 'Offline' | 'Unknown';

export function mapRunnerHealthToAvailability(
  dispatchAvailable: boolean,
  runnerStatus: RunnerHealthStatus | null,
): PublicAvailabilityStatus {
  if (!dispatchAvailable) return 'Offline';
  if (runnerStatus === 'READY') return 'Available';
  if (runnerStatus === 'BUSY') return 'Busy';
  if (runnerStatus === 'UNAVAILABLE') return 'Offline';
  return 'Unknown';
}

export function createLabHttpServer(options: {
  runsService?: ReturnType<typeof createLabRunsService>;
  hardwareDispatchAvailable?: boolean;
  workerAuthToken?: string;
  buildAuthToken?: string;
  checkRunnerHealth?: () => Promise<{ status: RunnerHealthStatus; checkedAt: string }>;
}) {
  const dispatchAvailable = options.hardwareDispatchAvailable ?? Boolean(options.runsService);
  const safeDecodeSegment = (raw: string): string | null => {
    try {
      return decodeURIComponent(raw);
    } catch {
      return null;
    }
  };
  return createServer(async (request, response) => {
    try {
      response.setHeader('content-type', 'application/json');
      response.setHeader('cache-control', 'no-store');
      const urlPath = (request.url ?? '/').split('?')[0];

      if (request.method === 'GET' && urlPath === '/health') {
        if (!options.checkRunnerHealth) {
          sendJson(response, 200, { ...BASE_HEALTH, hardwareDispatchAvailable: dispatchAvailable });
          return;
        }
        try {
          const probe = await options.checkRunnerHealth();
          sendJson(response, 200, {
            ...BASE_HEALTH,
            hardwareDispatchAvailable: dispatchAvailable,
            runnerStatus: probe.status,
            availability: mapRunnerHealthToAvailability(dispatchAvailable, probe.status),
            lastCheckedAt: probe.checkedAt,
          });
        } catch (err) {
          sendJson(response, 200, {
            ...BASE_HEALTH,
            hardwareDispatchAvailable: dispatchAvailable,
            runnerStatus: null,
            availability: 'Unknown',
            lastCheckedAt: new Date().toISOString(),
            runnerProbeError: err instanceof Error ? err.message : 'Health probe failed',
          });
        }
        return;
      }

      if (options.runsService && options.workerAuthToken && urlPath.startsWith('/internal/')) {
        if (!isWorkerAuthorized(request, options.workerAuthToken)) {
          sendJson(response, 401, { error: 'Unauthorized' });
          return;
        }
        if (request.method === 'GET' && urlPath === '/internal/jobs') {
          sendJson(response, 200, { jobs: await options.runsService.listBoundJobs() });
          return;
        }
        if (request.method === 'GET' && urlPath.startsWith('/internal/jobs/')) {
          const jobId = safeDecodeSegment(urlPath.slice('/internal/jobs/'.length));
          if (jobId === null) {
            sendJson(response, 400, { error: 'Invalid URL encoding' });
            return;
          }
          if (!jobId || jobId.includes('/')) {
            sendJson(response, 404, { error: 'Not found' });
            return;
          }
          try {
            const bundle = await options.runsService.readBoundJobRecord(jobId);
            if (!bundle.quote && !bundle.reservation) {
              sendJson(response, 404, { error: `Unknown job ${jobId}` });
              return;
            }
            sendJson(response, 200, bundle);
          } catch (err) {
            sendJson(response, 400, { error: err instanceof Error ? err.message : 'Invalid jobId' });
          }
          return;
        }
        if (request.method === 'POST' && urlPath.startsWith('/internal/jobs/') && urlPath.endsWith('/envelope')) {
          const jobId = safeDecodeSegment(urlPath.slice('/internal/jobs/'.length, -'/envelope'.length));
          if (jobId === null) {
            sendJson(response, 400, { error: 'Invalid URL encoding' });
            return;
          }
          if (!jobId || jobId.includes('/')) {
            sendJson(response, 404, { error: 'Not found' });
            return;
          }
          let body: Record<string, unknown>;
          try {
            body = await readJsonBody(request);
          } catch (err) {
            sendJson(response, 400, { error: (err as Error).message });
            return;
          }
          const res = await options.runsService.recordSettlementEnvelope(jobId, body);
          sendJson(response, res.status, res.body);
          return;
        }
        sendJson(response, 404, { error: 'Not found' });
        return;
      }

      if (options.runsService && (urlPath === '/builds' || urlPath.startsWith('/builds/'))) {
        if (!options.buildAuthToken) {
          sendJson(response, 503, { error: 'Authenticated build admission is not configured on this server' });
          return;
        }
        if (!isWorkerAuthorized(request, options.buildAuthToken)) {
          sendJson(response, 401, { error: 'Unauthorized' });
          return;
        }
        if (request.method === 'POST' && urlPath === '/builds') {
          let body: Record<string, unknown>;
          try {
            body = await readJsonBody(request, 128 * 1024);
          } catch (err) {
            sendJson(response, 400, { error: (err as Error).message });
            return;
          }
          const res = await options.runsService.handlePostBuilds(body);
          sendJson(response, res.status, res.body);
          return;
        }
        if (request.method === 'GET' && urlPath.startsWith('/builds/')) {
          const buildId = safeDecodeSegment(urlPath.slice('/builds/'.length));
          if (buildId === null) {
            sendJson(response, 400, { error: 'Invalid URL encoding' });
            return;
          }
          if (!buildId || buildId.includes('/')) {
            sendJson(response, 404, { error: 'Not found' });
            return;
          }
          const res = await options.runsService.handleGetBuild(buildId);
          sendJson(response, res.status, res.body);
          return;
        }
        sendJson(response, 404, { error: 'Not found' });
        return;
      }

      if (options.runsService && request.method === 'POST' && urlPath === '/runs') {
        let body: Record<string, unknown>;
        try {
          body = await readJsonBody(request);
        } catch (err) {
          sendJson(response, 400, { error: (err as Error).message });
          return;
        }
        const xPayment = typeof request.headers['x-payment'] === 'string' ? request.headers['x-payment'] : undefined;
        const res = await options.runsService.handlePostRuns(body, xPayment);
        sendJson(response, res.status, res.body);
        return;
      }

      if (options.runsService && request.method === 'GET' && urlPath.startsWith('/runs/')) {
        const jobId = safeDecodeSegment(urlPath.slice('/runs/'.length));
        if (jobId === null) {
          sendJson(response, 400, { error: 'Invalid URL encoding' });
          return;
        }
        if (!jobId || jobId.includes('/')) {
          sendJson(response, 404, { error: 'Not found' });
          return;
        }
        const res = await options.runsService.handleGetRun(jobId);
        sendJson(response, res.status, res.body);
        return;
      }

      sendJson(response, 404, { error: 'Not found' });
    } catch (err) {
      if (!response.headersSent) {
        sendJson(response, 500, { error: err instanceof Error ? err.message : 'Internal error' });
      } else if (!response.writableEnded) {
        response.end();
      }
    }
  });
}
