import { pathToFileURL } from 'node:url';
import { normalize } from 'viem/ens';
import type { Hex } from 'viem';
import guardDeployProof from '../../evidence/p2/3/guard-deploy-proof.json' with { type: 'json' };
import { ensClient } from './ens-client.ts';
import { client as signetClient, verifyGuardTx } from './signet.ts';

export const PINNED_GUARD_ADDRESS = guardDeployProof.contract as Hex;

export const OUTCOME_ENUM = {
  PASS: 1,
  FAIL: 2,
} as const;

export type ReceiptOutcome = keyof typeof OUTCOME_ENUM;

export interface HilReceiptRecord {
  runId: string;
  outcome: ReceiptOutcome;
  evidenceHash: Hex;
  txHash: string;
}

export interface EnsReceiptReader {
  getChainId(): Promise<number>;
  getEnsText(args: { name: string; key: string }): Promise<string | null>;
}

export type SignetReceiptVerifierClient = Parameters<typeof verifyGuardTx>[0];

export interface VerifyEnsReceiptDeps {
  ensReader?: EnsReceiptReader;
  tachiClient?: SignetReceiptVerifierClient;
  guardAddress?: Hex;
}

export interface VerifiedEnsReceipt {
  name: string;
  network: 'sepolia';
  signetNetwork: 'tachi-signet-1';
  guard: Hex;
  runId: string;
  outcome: ReceiptOutcome;
  outcomeCode: 1 | 2;
  evidenceHash: string;
  txHash: string;
  state: string;
  status: number;
  explorer: string;
  checkedAt: string;
}

/** Parse and strictly validate the JSON payload stored in the `hil.receipt` ENS text record. */
export function parseHilReceipt(rawText: string): HilReceiptRecord {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw Error('Malformed hil.receipt: expected valid JSON object');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw Error('Malformed hil.receipt: expected JSON object');
  }
  const obj = parsed as Record<string, unknown>;
  if (typeof obj.runId !== 'string' || !/^[1-9][0-9]*$/.test(obj.runId)) {
    throw Error('Malformed hil.receipt: runId must be a positive decimal string');
  }
  if (obj.outcome !== 'PASS' && obj.outcome !== 'FAIL') {
    throw Error('Malformed hil.receipt: outcome must be PASS or FAIL');
  }
  if (typeof obj.evidenceHash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(obj.evidenceHash)) {
    throw Error('Malformed hil.receipt: evidenceHash must be a 0x-prefixed 32-byte hex value');
  }
  if (typeof obj.txHash !== 'string' || !/^[0-9a-fA-F]{64}$/.test(obj.txHash)) {
    throw Error('Malformed hil.receipt: txHash must be a 64-character unprefixed hex value');
  }
  return {
    runId: obj.runId,
    outcome: obj.outcome,
    evidenceHash: obj.evidenceHash as Hex,
    txHash: obj.txHash,
  };
}

/** Resolve `hil.receipt` on Sepolia and verify its single matching `RunSettled` event on Tachi Signet. */
export async function verifyEnsReceipt(
  inputName: string,
  deps: VerifyEnsReceiptDeps = {},
): Promise<VerifiedEnsReceipt> {
  const trimmed = inputName.trim();
  if (!trimmed) {
    throw Error('Missing ENS name');
  }
  const name = normalize(trimmed);
  if (!name.includes('.')) {
    throw Error(`Invalid ENS name: ${name}`);
  }

  const ensReader = deps.ensReader ?? ensClient();
  if ((await ensReader.getChainId()) !== 11155111) {
    throw Error('ENS receipt verification requires Sepolia network');
  }

  const rawText = await ensReader.getEnsText({ name, key: 'hil.receipt' });
  if (!rawText) {
    throw Error(`Missing hil.receipt text record for ${name}`);
  }

  const receipt = parseHilReceipt(rawText);
  const outcomeCode = OUTCOME_ENUM[receipt.outcome];
  const guardAddress = deps.guardAddress ?? PINNED_GUARD_ADDRESS;
  const tachi = deps.tachiClient ?? signetClient();

  const verified = await verifyGuardTx(tachi, {
    hash: receipt.txHash,
    contract: guardAddress,
  });

  const settledEvents = verified.events.filter((ev) => ev.eventName === 'RunSettled');
  const matching = settledEvents.filter(
    (ev) =>
      String(ev.args.runId) === receipt.runId &&
      Number(ev.args.outcome) === outcomeCode &&
      typeof ev.args.evidenceHash === 'string' &&
      ev.args.evidenceHash.toLowerCase() === receipt.evidenceHash.toLowerCase(),
  );

  if (settledEvents.length !== 1 || matching.length !== 1) {
    throw Error(
      `Expected exactly one matching RunSettled event for run ${receipt.runId}, outcome ${receipt.outcome} (${outcomeCode}), and evidenceHash ${receipt.evidenceHash}`,
    );
  }

  return {
    name,
    network: 'sepolia',
    signetNetwork: 'tachi-signet-1',
    guard: guardAddress,
    runId: receipt.runId,
    outcome: receipt.outcome,
    outcomeCode,
    evidenceHash: String(matching[0].args.evidenceHash),
    txHash: receipt.txHash,
    state: verified.state,
    status: verified.receipt.status,
    explorer: verified.explorer,
    checkedAt: verified.checkedAt,
  };
}

function sanitizeErrorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message.replace(/https?:\/\/\S+/gi, '<redacted-url>');
}

async function main() {
  if (process.argv.length !== 3) {
    throw Error('Usage: npm --prefix server run ens:verify-receipt -- <name>');
  }
  const result = await verifyEnsReceipt(process.argv[2]);
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`ENS receipt verification failed: ${sanitizeErrorMessage(err)}`);
    process.exitCode = 1;
  });
}
