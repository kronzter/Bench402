import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { isAddress, zeroAddress, type Address, type Hex } from 'viem';
import {
  admitImage,
  generateJobId,
  jobIdCanonicalKey,
  validateJobId,
  type BenchFailRecord,
  type BenchInfraErrorRecord,
  type BenchPassRecord,
  type BenchSource,
  type ImageSelection,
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

export interface PersistedServerQuote {
  version: 1;
  jobId: string;
  jobIdHash: Hex;
  source: BenchSource;
  image: ImageSelection;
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
  const slotPath = join(storeDir, 'quote-slot.json');
  const quoteTtl = BigInt(options.config.quoteTtlSeconds ?? DEFAULT_QUOTE_TTL_SECONDS);
  const minLeaseRemaining = BigInt(options.config.minRemainingLeaseSeconds ?? 120);
  const resource = new URL('/runs', options.config.publicOrigin).toString();

  let mutexChain: Promise<void> = Promise.resolve();
  function withMutex<T>(fn: () => Promise<T>): Promise<T> {
    const next = mutexChain.then(fn, fn);
    mutexChain = next.then(() => undefined, () => undefined);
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
    ]);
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

  async function handleQuoteRequest(body: Record<string, unknown>): Promise<{ status: number; body: unknown }> {
    const buyerRaw = body.buyer;
    const sessionRaw = body.sessionId;
    const imageRaw = body.image;
    const recipeRaw = body.recipe ?? BLE_ADV_RECIPE;
    const expectedNameRaw = body.expectedName ?? BLE_ADV_EXPECTED_NAME;
    const suppliedSha = body.firmwareSha256 ?? body.firmwareHash;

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
    if (imageRaw !== 'buggy' && imageRaw !== 'fixed') {
      return { status: 400, body: { error: 'Unsupported image: only buggy and fixed are admitted' } };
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
        jobId = generateJobId().replace('p2-m2-', 'p2-m3-');
      }
    } catch (err) {
      return { status: 400, body: { error: (err as Error).message } };
    }

    const admitted = await admitImage(imageRaw, options.config.source);
    if (suppliedSha !== undefined) {
      if (typeof suppliedSha !== 'string') {
        return { status: 400, body: { error: 'firmwareSha256 must be a hex string' } };
      }
      const cleanSupplied = suppliedSha.toLowerCase().replace(/^0x/, '');
      if (cleanSupplied !== admitted.admittedSha256) {
        return { status: 400, body: { error: `Stale or mismatched firmware digest: expected ${admitted.admittedSha256}` } };
      }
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
          existingQuote.expectedName === BLE_ADV_EXPECTED_NAME &&
          existingQuote.admittedSha256 === admitted.admittedSha256;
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
        firmwareSha256: admitted.admittedSha256,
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
        firmwareSha256: admitted.admittedSha256,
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
        expectedName: BLE_ADV_EXPECTED_NAME,
        admittedSha256: admitted.admittedSha256,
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

      // Verify approved file and start runner in background (duplicate retries coalesce cleanly)
      await admitImage(quote.image, options.config.source);
      const failurePath = join(dispatchFailuresDir, `${key}.json`);
      const persistDispatchFailure = async (failure: PersistedDispatchFailure) => {
        try {
          await durableCreate(failurePath, failure);
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
        }
      };
      const runPromise = options.benchJobs
        .run({
          jobId,
          image: quote.image,
          expectedName: quote.expectedName,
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
      return { quote, reservation, jobStatus: sanitizedJobStatus, envelope, dispatchFailure };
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

export function createLabHttpServer(options: {
  runsService?: ReturnType<typeof createLabRunsService>;
  hardwareDispatchAvailable?: boolean;
  workerAuthToken?: string;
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
        sendJson(response, 200, { ...BASE_HEALTH, hardwareDispatchAvailable: dispatchAvailable });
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
