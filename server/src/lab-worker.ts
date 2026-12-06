import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { encodeFunctionData, type Address, type Hex } from 'viem';
import type { EVMReceipt, TachiClient } from '@tachibtc/tachi-sdk-ts';
import {
  APPROVED_HARDWARE_DIGESTS,
  FIXTURE_IMAGES,
  jobIdCanonicalKey,
  parseRun,
  validateJobId,
  type BenchFailRecord,
  type BenchInfraErrorRecord,
  type BenchIntent,
  type BenchPassRecord,
  type BenchProfile,
} from './bench-record.ts';
import { durableCreate } from './operations.ts';
import { TACHI_CHAIN_ID } from './discovery.ts';
import { freezeEvidenceRecord, freezeRefundReasonRecord, type FrozenReservationRef } from './evidence-hash.ts';
import type {
  PersistedDispatchFailure,
  PersistedReservationBinding,
  PersistedServerQuote,
  SanitizedBuildRecord,
} from './lab-service.ts';
import { BLE_ADV_AMOUNT, BLE_ADV_PARAMS_HASH, buildBleAdvQuote } from './runs-protocol.ts';
import { decodeGuardEvents, guardAbi, guardRead, verifyGuardTx, verifyNetwork } from './signet.ts';
import { executeSignetWrite, reconcileSignetOperation, type LoadedSigner, type SignetRpcClient } from './signet-tx.ts';

export interface WorkerJobBundle {
  quote: PersistedServerQuote | null;
  buildRecord?: Omit<SanitizedBuildRecord, 'createdAt'> & { createdAt?: string } | null;
  reservation: PersistedReservationBinding | null;
  jobStatus:
    | {
        state: 'completed';
        jobId: string;
        activeDispatcher: boolean;
        completedAt: string;
        record: BenchPassRecord | BenchFailRecord | BenchInfraErrorRecord;
      }
    | {
        state: 'unresolved';
        jobId: string;
        activeDispatcher: boolean;
        uncertainty: { reason: string; recordedAt: string } | null;
      }
    | {
        state: 'not_found';
        jobId: string;
        activeDispatcher: boolean;
      };
  envelope: Record<string, unknown> | null;
  dispatchFailure?: PersistedDispatchFailure | null;
}

export interface LabJobSource {
  listBoundJobs(): Promise<Array<{ jobId: string; runId: string; sessionId: string; settled: boolean }>>;
  getJobBundle(jobId: string): Promise<WorkerJobBundle>;
  publishEnvelope(jobId: string, envelope: Record<string, unknown>): Promise<void>;
}

export function createRemoteLabSource(options: {
  baseUrl: string;
  authToken: string;
  allowInsecureLocalhost?: boolean;
  fetcher?: typeof fetch;
}): LabJobSource {
  const url = new URL(options.baseUrl);
  const isLocal = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  if (url.protocol !== 'https:' && !(options.allowInsecureLocalhost && isLocal && url.protocol === 'http:')) {
    throw Error('Remote lab source requires HTTPS TLS origin');
  }
  const origin = url.origin;
  const fetcher = options.fetcher ?? fetch;
  const headers = { authorization: `Bearer ${options.authToken}` };

  return {
    async listBoundJobs() {
      const res = await fetcher(`${origin}/internal/jobs`, { headers, redirect: 'error' });
      if (!res.ok) throw Error(`Failed to list lab jobs (${res.status})`);
      const body = (await res.json()) as { jobs: Array<{ jobId: string; runId: string; sessionId: string; settled: boolean }> };
      return body.jobs;
    },
    async getJobBundle(jobId) {
      const res = await fetcher(`${origin}/internal/jobs/${encodeURIComponent(jobId)}`, { headers, redirect: 'error' });
      if (!res.ok) throw Error(`Failed to fetch job ${jobId} (${res.status})`);
      return (await res.json()) as WorkerJobBundle;
    },
    async publishEnvelope(jobId, envelope) {
      const res = await fetcher(`${origin}/internal/jobs/${encodeURIComponent(jobId)}/envelope`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify(envelope),
        redirect: 'error',
      });
      if (!res.ok) throw Error(`Failed to publish envelope for ${jobId} (${res.status})`);
    },
  };
}

export interface WorkerChainAdapter {
  readonly chainId: bigint;
  readonly labAddress: Address;
  readonly guardAddress: Address;
  readonly tokenAddress: Address;
  getChainTime(): Promise<bigint>;
  getRun(runId: bigint): Promise<{ sessionId: bigint; leaseDeadline: bigint; status: number }>;
  verifyReserveTransaction(txHash: string, expectedBuyer: Address): Promise<{
    hash: string;
    state: string;
    receipt: EVMReceipt & { from?: string; to?: string };
  }>;
  settle(params: {
    runId: bigint;
    outcome: 1 | 2;
    evidenceHash: Hex;
    operationId: string;
  }): Promise<{ hash: string; state: string; explorer: string }>;
  refund(params: {
    runId: bigint;
    reasonHash: Hex;
    operationId: string;
  }): Promise<{ hash: string; state: string; explorer: string }>;
  reconcileOperation(operationId: string): Promise<{ hash: string; state: string; explorer: string }>;
}

export function createSignetWorkerChain(options: {
  client: SignetRpcClient;
  signer: LoadedSigner;
  operationsDir: string;
  guardAddress: Address;
  tokenAddress: Address;
  pollAttempts?: number;
  pollIntervalMs?: number;
}): WorkerChainAdapter {
  const { client: c, signer, operationsDir, guardAddress, tokenAddress } = options;
  const pollAttempts = options.pollAttempts ?? 90;
  const pollIntervalMs = options.pollIntervalMs ?? 1000;

  return {
    chainId: BigInt(TACHI_CHAIN_ID),
    labAddress: signer.sender,
    guardAddress,
    tokenAddress,
    async getChainTime() {
      await verifyNetwork(c);
      const info = await c.getNodeInfo();
      if (typeof info.latest_block_time !== 'number' || info.latest_block_time <= 0) {
        throw Error('Signet latest_block_time unavailable');
      }
      return BigInt(info.latest_block_time);
    },
    async getRun(runId) {
      await verifyNetwork(c);
      const res = await guardRead(c, guardAddress, 'runs', [runId]) as readonly [bigint, bigint, number];
      return { sessionId: BigInt(res[0]), leaseDeadline: BigInt(res[1]), status: Number(res[2]) };
    },
    async verifyReserveTransaction(txHash, expectedBuyer) {
      const verified = await verifyGuardTx(c, { hash: txHash, contract: guardAddress, sender: expectedBuyer });
      return { hash: verified.hash, state: verified.state, receipt: verified.receipt };
    },
    async settle({ runId, outcome, evidenceHash, operationId }) {
      const data = encodeFunctionData({
        abi: guardAbi,
        functionName: 'settle',
        args: [runId, outcome, evidenceHash],
      });
      const verified = await executeSignetWrite({
        client: c,
        signer,
        operationsDir,
        mode: 'guard-tx',
        operationId,
        contract: guardAddress,
        data,
        metadata: { action: 'settle', runId: runId.toString(), outcome, evidenceHash },
        pollAttempts,
        pollIntervalMs,
        verifyCommitted: async ({ hash }) => {
          const tx = await verifyGuardTx(c, { hash, contract: guardAddress, sender: signer.sender });
          const ev = decodeGuardEvents(tx.receipt, guardAddress).find(e => e.eventName === 'RunSettled');
          if (!ev) throw Error('Missing RunSettled event');
          return tx;
        },
      });
      return { hash: verified.hash, state: verified.state, explorer: verified.explorer };
    },
    async refund({ runId, reasonHash, operationId }) {
      const data = encodeFunctionData({
        abi: guardAbi,
        functionName: 'refund',
        args: [runId, reasonHash],
      });
      const verified = await executeSignetWrite({
        client: c,
        signer,
        operationsDir,
        mode: 'guard-tx',
        operationId,
        contract: guardAddress,
        data,
        metadata: { action: 'refund', runId: runId.toString(), reasonHash },
        pollAttempts,
        pollIntervalMs,
        verifyCommitted: async ({ hash }) => {
          const tx = await verifyGuardTx(c, { hash, contract: guardAddress, sender: signer.sender });
          const ev = decodeGuardEvents(tx.receipt, guardAddress).find(e => e.eventName === 'RunRefunded');
          if (!ev) throw Error('Missing RunRefunded event');
          return tx;
        },
      });
      return { hash: verified.hash, state: verified.state, explorer: verified.explorer };
    },
    async reconcileOperation(operationId) {
      const signedPath = join(resolve(operationsDir), `${operationId}.signed.json`);
      const res = await reconcileSignetOperation(c, signedPath, signer.pubKey) as {
        hash: string;
        state: string;
        explorer: string;
      };
      return res;
    },
  };
}

interface PersistedWorkerAction {
  version: 1;
  jobId: string;
  runId: string;
  kind: 'settlement' | 'refund';
  operationId: string;
  outcome?: 'PASS' | 'FAIL';
  code?: string;
  evidenceHash?: Hex;
  reasonHash?: Hex;
  createdAt: string;
}

async function readJsonOrNull<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

export function createLabWorker(options: {
  workerDir: string;
  profile: BenchProfile;
  chain: WorkerChainAdapter;
  source: LabJobSource;
}) {
  const workerDir = resolve(options.workerDir);
  let mutex: Promise<void> = Promise.resolve();
  function withMutex<T>(fn: () => Promise<T>): Promise<T> {
    const next = mutex.then(fn, fn);
    mutex = next.then(() => undefined, () => undefined);
    return next;
  }

  async function verifyBindings(bundle: WorkerJobBundle): Promise<{
    quote: PersistedServerQuote;
    reservation: PersistedReservationBinding;
    intent: BenchIntent;
    reservationRef: FrozenReservationRef;
  }> {
    const { quote, reservation } = bundle;
    if (!quote || !reservation) {
      throw Error('Job bundle missing quote or reservation');
    }
    if (quote.source !== options.profile.source) {
      throw Error(`Job source ${quote.source} does not match worker profile source ${options.profile.source}`);
    }
    if (
      BigInt(quote.chainId) !== options.chain.chainId ||
      quote.guard.toLowerCase() !== options.chain.guardAddress.toLowerCase() ||
      quote.token.toLowerCase() !== options.chain.tokenAddress.toLowerCase() ||
      quote.payee.toLowerCase() !== options.chain.labAddress.toLowerCase()
    ) {
      throw Error('Quote contract, token, chain, or payee mismatches worker configuration');
    }
    if (quote.image === 'built') {
      const br = bundle.buildRecord;
      if (
        !quote.build ||
        !br ||
        br.status !== 'ADMITTED' ||
        br.buildId !== quote.build.buildId ||
        br.base !== quote.build.base ||
        br.diffSha256 !== quote.build.diffSha256 ||
        !br.imageSha256 ||
        br.imageSha256 !== quote.admittedSha256
      ) {
        throw Error('Built quote digest or buildRecord verification failed');
      }
    } else {
      const expectedSha =
        options.profile.source === 'hardware'
          ? APPROVED_HARDWARE_DIGESTS[quote.image]
          : FIXTURE_IMAGES[quote.image].admittedSha256;
      if (quote.admittedSha256 !== expectedSha) {
        throw Error(`Quote digest ${quote.admittedSha256} does not match approved ${quote.image} digest ${expectedSha}`);
      }
    }
    const rebuilt = buildBleAdvQuote({
      chainId: options.chain.chainId,
      guard: options.chain.guardAddress,
      quoteId: quote.quoteId,
      sessionId: BigInt(quote.sessionId),
      buyer: quote.buyer,
      jobId: quote.jobId,
      firmwareSha256: quote.admittedSha256,
      expiresAt: BigInt(quote.expiresAt),
      payee: options.chain.labAddress,
    });
    if (rebuilt.quoteHash.toLowerCase() !== quote.quoteHash.toLowerCase() || rebuilt.jobIdHash.toLowerCase() !== quote.jobIdHash.toLowerCase()) {
      throw Error('Quote hash or jobIdHash verification failed');
    }
    if (
      reservation.jobId !== quote.jobId ||
      reservation.quoteHash.toLowerCase() !== quote.quoteHash.toLowerCase() ||
      reservation.sessionId !== quote.sessionId ||
      reservation.buyer.toLowerCase() !== quote.buyer.toLowerCase()
    ) {
      throw Error('Reservation metadata disagrees with quote');
    }

    const verifiedTx = await options.chain.verifyReserveTransaction(reservation.reserveTx, quote.buyer);
    const ev = decodeGuardEvents(verifiedTx.receipt, options.chain.guardAddress).find(e => e.eventName === 'RunReserved');
    if (!ev) throw Error('Reservation transaction missing RunReserved event');
    const args = ev.args as {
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
    if (
      args.runId !== BigInt(reservation.runId) ||
      args.sessionId !== BigInt(quote.sessionId) ||
      args.buyer?.toLowerCase() !== quote.buyer.toLowerCase() ||
      args.quoteHash?.toLowerCase() !== quote.quoteHash.toLowerCase() ||
      args.jobId?.toLowerCase() !== quote.jobIdHash.toLowerCase() ||
      args.firmwareHash?.toLowerCase() !== `0x${quote.admittedSha256}` ||
      args.paramsHash?.toLowerCase() !== BLE_ADV_PARAMS_HASH.toLowerCase() ||
      args.amount !== BLE_ADV_AMOUNT ||
      args.payee?.toLowerCase() !== options.chain.labAddress.toLowerCase()
    ) {
      throw Error('On-chain RunReserved event disagrees with persisted quote');
    }

    const intent: BenchIntent = {
      jobId: quote.jobId,
      recipe: 'ble.adv',
      expectedName: quote.expectedName,
      image: quote.image,
      imagePath: quote.image === 'built' ? 'built.bin' : `${quote.image}.bin`,
      admittedSha256: quote.admittedSha256,
      expectedSource: options.profile.source,
      benchId: options.profile.benchId,
      ...(quote.build ? { build: quote.build } : {}),
    };
    const reservationRef: FrozenReservationRef = {
      guard: options.chain.guardAddress,
      chainId: options.chain.chainId.toString(),
      sessionId: reservation.sessionId,
      runId: reservation.runId,
      reserveTx: reservation.reserveTx,
      quoteHash: reservation.quoteHash,
      buyer: quote.buyer,
      payee: options.chain.labAddress,
      amount: BLE_ADV_AMOUNT.toString(),
      jobId: quote.jobId,
      jobIdHash: quote.jobIdHash,
    };
    return { quote, reservation, intent, reservationRef };
  }

  async function finalizeEnvelope(
    jobId: string,
    settlementPath: string,
    publishedPath: string,
    envelope: Record<string, unknown>,
  ) {
    try {
      await durableCreate(settlementPath, envelope);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
    await options.source.publishEnvelope(jobId, envelope);
    try {
      await durableCreate(publishedPath, { jobId, publishedAt: new Date().toISOString() });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
  }

  async function executeRefundAction(params: {
    jobId: string;
    key: string;
    runId: bigint;
    settlementPath: string;
    publishedPath: string;
    actionPath: string;
    reservationRef: FrozenReservationRef;
    approvedSha256: string;
    code: string;
    detail: string;
    intent?: BenchIntent;
    profile?: BenchProfile;
    record?: BenchInfraErrorRecord;
    reason?: string;
  }) {
    const frozenPath = join(workerDir, `${params.key}.refund.frozen.json`);
    const frozen = await freezeRefundReasonRecord({
      outPath: frozenPath,
      reservation: params.reservationRef,
      approvedSha256: params.approvedSha256,
      code: params.code,
      detail: params.detail,
      ...(params.intent && params.profile && params.record
        ? { intent: params.intent, profile: params.profile, record: params.record }
        : { reason: params.reason ?? params.detail }),
    });
    const operationId = randomUUID();
    await durableCreate(params.actionPath, {
      version: 1,
      jobId: params.jobId,
      runId: params.runId.toString(),
      kind: 'refund',
      operationId,
      code: frozen.code,
      reasonHash: frozen.reasonHash,
      createdAt: new Date().toISOString(),
    } satisfies PersistedWorkerAction);
    const sent = await options.chain.refund({
      runId: params.runId,
      reasonHash: frozen.reasonHash,
      operationId,
    });
    const envelope = {
      version: 1,
      kind: 'refund',
      jobId: params.jobId,
      runId: params.runId.toString(),
      code: frozen.code,
      reasonHash: frozen.reasonHash,
      txHash: sent.hash,
      state: sent.state,
      explorer: sent.explorer,
      settledAt: new Date().toISOString(),
    };
    await finalizeEnvelope(params.jobId, params.settlementPath, params.publishedPath, envelope);
    return {
      action: 'refunded' as const,
      jobId: params.jobId,
      code: frozen.code,
      reasonHash: frozen.reasonHash,
      txHash: sent.hash,
    };
  }

  return {
    workerDir,
    async processJob(jobIdRaw: string): Promise<
      | { action: 'already-settled'; jobId: string; envelope: Record<string, unknown> }
      | { action: 'already-terminal'; jobId: string; runStatus: number }
      | { action: 'pending-execution'; jobId: string }
      | { action: 'suspended'; jobId: string; reason: string }
      | { action: 'lease-expired'; jobId: string }
      | { action: 'settled'; jobId: string; outcome: 'PASS' | 'FAIL'; evidenceHash: Hex; txHash: string }
      | { action: 'refunded'; jobId: string; code: string; reasonHash: Hex; txHash: string }
    > {
      const jobId = validateJobId(jobIdRaw);
      const key = jobIdCanonicalKey(jobId);

      return withMutex(async () => {
        await mkdir(workerDir, { recursive: true, mode: 0o700 });
        const settlementPath = join(workerDir, `${key}.settlement.json`);
        const publishedPath = join(workerDir, `${key}.settlement-published.json`);
        const actionPath = join(workerDir, `${key}.worker-action.json`);

        const existingSettlement = await readJsonOrNull<Record<string, unknown>>(settlementPath);
        if (existingSettlement) {
          const alreadyPublished = await readJsonOrNull<Record<string, unknown>>(publishedPath);
          if (alreadyPublished) {
            return { action: 'already-settled', jobId, envelope: existingSettlement };
          }
          await finalizeEnvelope(jobId, settlementPath, publishedPath, existingSettlement);
          if (existingSettlement.kind === 'settlement') {
            return {
              action: 'settled',
              jobId,
              outcome: existingSettlement.outcome as 'PASS' | 'FAIL',
              evidenceHash: existingSettlement.evidenceHash as Hex,
              txHash: String(existingSettlement.txHash),
            };
          }
          return {
            action: 'refunded',
            jobId,
            code: String(existingSettlement.code ?? 'INFRA_ERROR'),
            reasonHash: existingSettlement.reasonHash as Hex,
            txHash: String(existingSettlement.txHash),
          };
        }

        const existingAction = await readJsonOrNull<PersistedWorkerAction>(actionPath);
        if (existingAction) {
          const reconciled = await options.chain.reconcileOperation(existingAction.operationId);
          const envelope = {
            version: 1,
            kind: existingAction.kind,
            jobId,
            runId: existingAction.runId,
            ...(existingAction.outcome ? { outcome: existingAction.outcome } : {}),
            ...(existingAction.code ? { code: existingAction.code } : {}),
            ...(existingAction.evidenceHash ? { evidenceHash: existingAction.evidenceHash } : {}),
            ...(existingAction.reasonHash ? { reasonHash: existingAction.reasonHash } : {}),
            txHash: reconciled.hash,
            state: reconciled.state,
            explorer: reconciled.explorer,
            settledAt: new Date().toISOString(),
          };
          await finalizeEnvelope(jobId, settlementPath, publishedPath, envelope);
          if (existingAction.kind === 'settlement') {
            return {
              action: 'settled',
              jobId,
              outcome: existingAction.outcome!,
              evidenceHash: existingAction.evidenceHash!,
              txHash: reconciled.hash,
            };
          }
          return {
            action: 'refunded',
            jobId,
            code: existingAction.code!,
            reasonHash: existingAction.reasonHash!,
            txHash: reconciled.hash,
          };
        }

        const bundle = await options.source.getJobBundle(jobId);
        let verified;
        try {
          verified = await verifyBindings(bundle);
        } catch (err) {
          return { action: 'suspended', jobId, reason: (err as Error).message };
        }

        const runId = BigInt(verified.reservation.runId);
        const onChainRun = await options.chain.getRun(runId);
        if (onChainRun.status !== 1) {
          return { action: 'already-terminal', jobId, runStatus: onChainRun.status };
        }

        if (bundle.jobStatus.state === 'unresolved') {
          return {
            action: 'suspended',
            jobId,
            reason: bundle.jobStatus.uncertainty?.reason ?? 'Job execution unresolved; reconcile before settling',
          };
        }

        if (bundle.jobStatus.state === 'not_found') {
          if (bundle.dispatchFailure && !bundle.jobStatus.activeDispatcher) {
            return executeRefundAction({
              jobId,
              key,
              runId,
              settlementPath,
              publishedPath,
              actionPath,
              reservationRef: verified.reservationRef,
              approvedSha256: verified.quote.admittedSha256,
              code: bundle.dispatchFailure.code,
              detail: bundle.dispatchFailure.detail,
              reason: bundle.dispatchFailure.detail,
            });
          }
          return { action: 'pending-execution', jobId };
        }

        const record = bundle.jobStatus.record;
        try {
          parseRun(record, verified.intent, options.profile);
        } catch (err) {
          return { action: 'suspended', jobId, reason: `Malformed producer record: ${(err as Error).message}` };
        }

        if (record.outcome === 'PASS' || record.outcome === 'FAIL') {
          const chainTime = await options.chain.getChainTime();
          if (chainTime >= onChainRun.leaseDeadline) {
            return { action: 'lease-expired', jobId };
          }
          const frozenPath = join(workerDir, `${key}.evidence.frozen.json`);
          const frozen = await freezeEvidenceRecord({
            outPath: frozenPath,
            reservation: verified.reservationRef,
            intent: verified.intent,
            profile: options.profile,
            record,
          });
          const operationId = randomUUID();
          await durableCreate(actionPath, {
            version: 1,
            jobId,
            runId: verified.reservation.runId,
            kind: 'settlement',
            operationId,
            outcome: frozen.outcome,
            evidenceHash: frozen.evidenceHash,
            createdAt: new Date().toISOString(),
          } satisfies PersistedWorkerAction);
          const sent = await options.chain.settle({
            runId,
            outcome: frozen.outcome === 'PASS' ? 1 : 2,
            evidenceHash: frozen.evidenceHash,
            operationId,
          });
          const envelope = {
            version: 1,
            kind: 'settlement',
            jobId,
            runId: verified.reservation.runId,
            outcome: frozen.outcome,
            evidenceHash: frozen.evidenceHash,
            txHash: sent.hash,
            state: sent.state,
            explorer: sent.explorer,
            settledAt: new Date().toISOString(),
          };
          await finalizeEnvelope(jobId, settlementPath, publishedPath, envelope);
          return {
            action: 'settled',
            jobId,
            outcome: frozen.outcome,
            evidenceHash: frozen.evidenceHash,
            txHash: sent.hash,
          };
        }

        if (record.outcome === 'INFRA_ERROR') {
          return executeRefundAction({
            jobId,
            key,
            runId,
            settlementPath,
            publishedPath,
            actionPath,
            reservationRef: verified.reservationRef,
            approvedSha256: verified.quote.admittedSha256,
            code: record.finding.code,
            detail: record.finding.detail,
            intent: verified.intent,
            profile: options.profile,
            record,
          });
        }

        return { action: 'suspended', jobId, reason: 'Unexpected BUSY completion record' };
      });
    },

    async refundUnhonorableReservation(jobIdRaw: string, code: string, detail: string) {
      const jobId = validateJobId(jobIdRaw);
      const key = jobIdCanonicalKey(jobId);
      return withMutex(async () => {
        await mkdir(workerDir, { recursive: true, mode: 0o700 });
        const settlementPath = join(workerDir, `${key}.settlement.json`);
        const publishedPath = join(workerDir, `${key}.settlement-published.json`);
        const actionPath = join(workerDir, `${key}.worker-action.json`);
        const existingSettlement = await readJsonOrNull<Record<string, unknown>>(settlementPath);
        if (existingSettlement) {
          const alreadyPublished = await readJsonOrNull<Record<string, unknown>>(publishedPath);
          if (alreadyPublished) {
            return { action: 'already-settled' as const, jobId, envelope: existingSettlement };
          }
          await finalizeEnvelope(jobId, settlementPath, publishedPath, existingSettlement);
          return {
            action: 'refunded' as const,
            jobId,
            code: String(existingSettlement.code ?? code),
            reasonHash: existingSettlement.reasonHash as Hex,
            txHash: String(existingSettlement.txHash),
          };
        }
        const existingAction = await readJsonOrNull<PersistedWorkerAction>(actionPath);
        if (existingAction) {
          const reconciled = await options.chain.reconcileOperation(existingAction.operationId);
          return {
            action: 'refunded' as const,
            jobId,
            code: existingAction.code!,
            reasonHash: existingAction.reasonHash!,
            txHash: reconciled.hash,
          };
        }
        const bundle = await options.source.getJobBundle(jobId);
        const verified = await verifyBindings(bundle);
        const runId = BigInt(verified.reservation.runId);
        const onChainRun = await options.chain.getRun(runId);
        if (onChainRun.status !== 1) {
          return { action: 'already-terminal' as const, jobId, runStatus: onChainRun.status };
        }
        return executeRefundAction({
          jobId,
          key,
          runId,
          settlementPath,
          publishedPath,
          actionPath,
          reservationRef: verified.reservationRef,
          approvedSha256: verified.quote.admittedSha256,
          code,
          detail,
          reason: detail,
        });
      });
    },
  };
}
