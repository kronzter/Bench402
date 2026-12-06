import { mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { keccak256, type Address, type Hex } from 'viem';
import {
  parseRun,
  type BenchFailRecord,
  type BenchInfraErrorRecord,
  type BenchIntent,
  type BenchPassRecord,
  type BenchProfile,
  type BuiltBuildRef,
} from './bench-record.ts';
import { durableCreate } from './operations.ts';

export interface FrozenReservationRef {
  guard: Address;
  chainId: string;
  sessionId: string;
  runId: string;
  reserveTx: string;
  quoteHash: Hex;
  buyer: Address;
  payee: Address;
  amount: string;
  jobId: string;
  jobIdHash: Hex;
}

export interface FrozenEvidencePayload {
  version: 'bench402.evidence.v1';
  jobId: string;
  jobIdHash: Hex;
  approvedSha256: string;
  build?: BuiltBuildRef;
  reservation: FrozenReservationRef;
  record: BenchPassRecord | BenchFailRecord;
}

export interface FrozenRefundReasonPayload {
  version: 'bench402.refund.v1';
  jobId: string;
  jobIdHash: Hex;
  approvedSha256: string;
  reservation: FrozenReservationRef;
  code: string;
  detail: string;
  diagnostics: {
    record?: BenchInfraErrorRecord;
    reason?: string;
  };
}

export function hashFrozenUtf8(serializedUtf8: string): Hex {
  return keccak256(Buffer.from(serializedUtf8, 'utf8'));
}

async function persistFrozenBytes(outPath: string, payload: unknown): Promise<{ serialized: string; hash: Hex }> {
  await mkdir(dirname(outPath), { recursive: true, mode: 0o700 });
  const serialized = JSON.stringify(payload, null, 2) + '\n';
  const hash = hashFrozenUtf8(serialized);
  try {
    await durableCreate(outPath, payload);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    const existing = await readFile(outPath, 'utf8');
    if (existing !== serialized) {
      throw Error(`Frozen record conflict at ${outPath}: existing bytes differ`);
    }
  }
  return { serialized, hash };
}

export async function rehashFrozenFile(filePath: string): Promise<{ hash: Hex; parsed: unknown }> {
  const raw = await readFile(filePath, 'utf8');
  return {
    hash: hashFrozenUtf8(raw),
    parsed: JSON.parse(raw),
  };
}

export async function freezeEvidenceRecord(options: {
  outPath: string;
  reservation: FrozenReservationRef;
  intent: BenchIntent;
  profile: BenchProfile;
  record: unknown;
}): Promise<{ outcome: 'PASS' | 'FAIL'; evidenceHash: Hex; payload: FrozenEvidencePayload }> {
  const validated = parseRun(options.record, options.intent, options.profile);
  if (validated.outcome !== 'PASS' && validated.outcome !== 'FAIL') {
    throw Error(`Expected PASS or FAIL measurement for settlement evidence, got ${validated.outcome}`);
  }
  if (validated.jobId !== options.reservation.jobId) {
    throw Error(`Record jobId ${validated.jobId} mismatches reservation jobId ${options.reservation.jobId}`);
  }
  const payload: FrozenEvidencePayload = {
    version: 'bench402.evidence.v1',
    jobId: options.reservation.jobId,
    jobIdHash: options.reservation.jobIdHash,
    approvedSha256: options.intent.admittedSha256,
    ...(options.intent.build ? { build: options.intent.build } : {}),
    reservation: options.reservation,
    record: validated,
  };
  const { hash } = await persistFrozenBytes(options.outPath, payload);
  return { outcome: validated.outcome, evidenceHash: hash, payload };
}

export async function freezeRefundReasonRecord(options: {
  outPath: string;
  reservation: FrozenReservationRef;
  approvedSha256: string;
  code: string;
  detail: string;
  intent?: BenchIntent;
  profile?: BenchProfile;
  record?: unknown;
  reason?: string;
}): Promise<{ code: string; reasonHash: Hex; payload: FrozenRefundReasonPayload }> {
  let validatedInfra: BenchInfraErrorRecord | undefined;
  if (options.record !== undefined) {
    if (!options.intent || !options.profile) {
      throw Error('Validating refund producer record requires intent and profile');
    }
    const validated = parseRun(options.record, options.intent, options.profile);
    if (validated.outcome !== 'INFRA_ERROR') {
      throw Error(`Expected INFRA_ERROR record for refund, got ${validated.outcome}`);
    }
    validatedInfra = validated;
  }
  const payload: FrozenRefundReasonPayload = {
    version: 'bench402.refund.v1',
    jobId: options.reservation.jobId,
    jobIdHash: options.reservation.jobIdHash,
    approvedSha256: options.approvedSha256,
    reservation: options.reservation,
    code: options.code,
    detail: options.detail,
    diagnostics: {
      ...(validatedInfra ? { record: validatedInfra } : {}),
      ...(options.reason ? { reason: options.reason } : {}),
    },
  };
  const { hash } = await persistFrozenBytes(options.outPath, payload);
  return { code: options.code, reasonHash: hash, payload };
}
