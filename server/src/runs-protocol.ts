import { isAddress, keccak256, toHex, zeroAddress, type Address, type Hex } from 'viem';
import { hashQuote, type Quote } from './quotes.ts';
import type { BenchSource } from './bench-record.ts';

export const BLE_ADV_RECIPE = 'ble.adv';
export const BLE_ADV_RECIPE_ID = 1;
export const BLE_ADV_EXPECTED_NAME = 'LabSensor';
export const BLE_ADV_WINDOW_MS = 5000;
export const BLE_ADV_PARAMS = `${BLE_ADV_EXPECTED_NAME}:${BLE_ADV_WINDOW_MS}`;
export const BLE_ADV_PARAMS_HASH: Hex = keccak256(toHex(BLE_ADV_PARAMS));
export const BLE_ADV_AMOUNT = 20_000n;
export const SESSION_BUDGET = 60_000n;
export const SESSION_MAX_RUNS = 2;
export const TOKEN_DECIMALS = 6;
export const DEFAULT_QUOTE_TTL_SECONDS = 120;
export const DEFAULT_PAYMENT_WAIT_SECONDS = 120;

const BYTES32_RE = /^0x[0-9a-fA-F]{64}$/;

export function hashJobId(jobId: string): Hex {
  return keccak256(toHex(jobId));
}

export function buildBleAdvQuote(params: {
  chainId: bigint;
  guard: Address;
  quoteId: Hex;
  sessionId: bigint;
  buyer: Address;
  jobId: string;
  firmwareSha256: string;
  expiresAt: bigint;
  payee: Address;
}): { quote: Quote; quoteHash: Hex; jobIdHash: Hex } {
  const shaClean = params.firmwareSha256.toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]{64}$/.test(shaClean)) {
    throw Error('firmwareSha256 must be a 64-char hex SHA-256');
  }
  if (!BYTES32_RE.test(params.quoteId)) {
    throw Error('quoteId must be bytes32 hex');
  }
  if (!isAddress(params.guard) || !isAddress(params.buyer) || !isAddress(params.payee)) {
    throw Error('guard, buyer, and payee must be valid addresses');
  }
  const jobIdHash = hashJobId(params.jobId);
  const quote: Quote = {
    quoteId: params.quoteId.toLowerCase() as Hex,
    sessionId: params.sessionId,
    buyer: params.buyer,
    jobId: jobIdHash,
    firmwareHash: `0x${shaClean}` as Hex,
    recipeId: BLE_ADV_RECIPE_ID,
    paramsHash: BLE_ADV_PARAMS_HASH,
    amount: BLE_ADV_AMOUNT,
    expiresAt: params.expiresAt,
    payee: params.payee,
  };
  const quoteHash = hashQuote(params.chainId, params.guard, quote);
  return { quote, quoteHash, jobIdHash };
}

export interface X402QuoteEnvelope {
  x402Version: 1;
  error: string;
  accepts: [
    {
      scheme: 'escrow-reserve';
      network: 'tachi-signet';
      maxAmountRequired: string;
      resource: string;
      description: string;
      mimeType: 'application/json';
      payTo: Address;
      maxTimeoutSeconds: number;
      asset: Address;
      extra: {
        source: BenchSource;
        chainId: string;
        guard: Address;
        assetSymbol: 'TestUSD';
        assetDecimals: 6;
        recipe: 'ble.adv';
        recipeId: 1;
        expectedName: 'LabSensor';
        windowMs: 5000;
        paramsHash: Hex;
        firmwareHash: Hex;
        jobId: string;
        jobIdHash: Hex;
        quoteId: Hex;
        sessionId: string;
        buyer: Address;
        quoteHash: Hex;
        quoteExpiresAt: number;
      };
    },
  ];
}

export function build402Envelope(params: {
  source: BenchSource;
  resource: string;
  token: Address;
  guard: Address;
  chainId: bigint;
  jobId: string;
  firmwareSha256: string;
  quote: Quote;
  quoteHash: Hex;
  maxTimeoutSeconds?: number;
}): X402QuoteEnvelope {
  return {
    x402Version: 1,
    error: 'Payment reservation required',
    accepts: [
      {
        scheme: 'escrow-reserve',
        network: 'tachi-signet',
        maxAmountRequired: params.quote.amount.toString(),
        resource: params.resource,
        description: 'ESP32-S3 BLE advertising test',
        mimeType: 'application/json',
        payTo: params.quote.payee,
        maxTimeoutSeconds: params.maxTimeoutSeconds ?? DEFAULT_PAYMENT_WAIT_SECONDS,
        asset: params.token,
        extra: {
          source: params.source,
          chainId: `0x${params.chainId.toString(16)}`,
          guard: params.guard,
          assetSymbol: 'TestUSD',
          assetDecimals: TOKEN_DECIMALS,
          recipe: BLE_ADV_RECIPE,
          recipeId: BLE_ADV_RECIPE_ID,
          expectedName: BLE_ADV_EXPECTED_NAME,
          windowMs: BLE_ADV_WINDOW_MS,
          paramsHash: params.quote.paramsHash,
          firmwareHash: params.quote.firmwareHash,
          jobId: params.jobId,
          jobIdHash: params.quote.jobId,
          quoteId: params.quote.quoteId,
          sessionId: params.quote.sessionId.toString(),
          buyer: params.quote.buyer,
          quoteHash: params.quoteHash,
          quoteExpiresAt: Number(params.quote.expiresAt),
        },
      },
    ],
  };
}

export interface ExpectedQuoteTerms {
  expectedResource: string;
  expectedPayee: Address;
  expectedToken: Address;
  expectedGuard: Address;
  expectedChainId: bigint;
  expectedBuyer: Address;
  expectedSessionId: bigint;
  expectedJobId: string;
  expectedFirmwareSha256: string;
  expectedName: string;
  currentChainTime: bigint;
}

export function verify402EnvelopeAgainstQuote(
  raw: unknown,
  expected: ExpectedQuoteTerms,
): { quote: Quote; quoteHash: Hex; jobId: string; source: BenchSource } {
  const env = raw as X402QuoteEnvelope | null;
  if (!env || env.x402Version !== 1 || !Array.isArray(env.accepts) || env.accepts.length < 1) {
    throw Error('Invalid v1 402 envelope');
  }
  const accept = env.accepts[0];
  if (!accept || accept.scheme !== 'escrow-reserve' || accept.network !== 'tachi-signet') {
    throw Error('Unsupported 402 payment scheme or network');
  }
  if (accept.resource !== expected.expectedResource) {
    throw Error(`Quoted resource ${accept.resource} does not match verified origin ${expected.expectedResource}`);
  }
  if (!isAddress(accept.payTo) || accept.payTo === zeroAddress || accept.payTo.toLowerCase() !== expected.expectedPayee.toLowerCase()) {
    throw Error(`Quoted payee ${accept.payTo} differs from verified ENS payee ${expected.expectedPayee}`);
  }
  if (!isAddress(accept.asset) || accept.asset.toLowerCase() !== expected.expectedToken.toLowerCase()) {
    throw Error(`Quoted asset ${accept.asset} differs from verified token ${expected.expectedToken}`);
  }
  if (accept.maxAmountRequired !== BLE_ADV_AMOUNT.toString()) {
    throw Error(`Quoted amount ${accept.maxAmountRequired} does not equal ${BLE_ADV_AMOUNT.toString()}`);
  }
  const extra = accept.extra;
  if (!extra || !isAddress(extra.guard) || extra.guard.toLowerCase() !== expected.expectedGuard.toLowerCase()) {
    throw Error('Quoted guard differs from verified guard');
  }
  if (BigInt(extra.chainId) !== expected.expectedChainId) {
    throw Error('Quoted chainId mismatch');
  }
  if (extra.assetDecimals !== TOKEN_DECIMALS || extra.assetSymbol !== 'TestUSD') {
    throw Error('Quoted token decimals or symbol mismatch');
  }
  if (extra.recipe !== BLE_ADV_RECIPE || extra.recipeId !== BLE_ADV_RECIPE_ID || extra.windowMs !== BLE_ADV_WINDOW_MS) {
    throw Error('Quoted recipe or capture window mismatch');
  }
  if (extra.expectedName !== expected.expectedName || extra.expectedName !== BLE_ADV_EXPECTED_NAME) {
    throw Error('Quoted expectedName mismatch');
  }
  if (extra.paramsHash.toLowerCase() !== BLE_ADV_PARAMS_HASH.toLowerCase()) {
    throw Error('Quoted paramsHash mismatch');
  }
  if (extra.jobId !== expected.expectedJobId || extra.jobIdHash.toLowerCase() !== hashJobId(expected.expectedJobId).toLowerCase()) {
    throw Error('Quoted jobId binding mismatch');
  }
  const expectedFw = `0x${expected.expectedFirmwareSha256.toLowerCase().replace(/^0x/, '')}`;
  if (extra.firmwareHash.toLowerCase() !== expectedFw) {
    throw Error('Quoted firmwareHash mismatch');
  }
  if (BigInt(extra.sessionId) !== expected.expectedSessionId) {
    throw Error('Quoted sessionId mismatch');
  }
  if (!isAddress(extra.buyer) || extra.buyer.toLowerCase() !== expected.expectedBuyer.toLowerCase()) {
    throw Error('Quoted buyer mismatch');
  }
  if (!BYTES32_RE.test(extra.quoteId)) {
    throw Error('Quoted quoteId invalid');
  }
  const expiresAt = BigInt(extra.quoteExpiresAt);
  if (expiresAt <= expected.currentChainTime) {
    throw Error('Quote is already expired against chain time');
  }
  const built = buildBleAdvQuote({
    chainId: expected.expectedChainId,
    guard: expected.expectedGuard,
    quoteId: extra.quoteId,
    sessionId: expected.expectedSessionId,
    buyer: expected.expectedBuyer,
    jobId: expected.expectedJobId,
    firmwareSha256: expected.expectedFirmwareSha256,
    expiresAt,
    payee: expected.expectedPayee,
  });
  if (built.quoteHash.toLowerCase() !== extra.quoteHash.toLowerCase()) {
    throw Error('Quoted quoteHash does not match canonical quote encoding');
  }
  return {
    quote: built.quote,
    quoteHash: built.quoteHash,
    jobId: extra.jobId,
    source: extra.source,
  };
}

export interface PaymentHeaderPayload {
  reserveTx: string;
  runId: string;
  sessionId: string;
  quoteHash: Hex;
  jobId: string;
}

export interface X402PaymentEnvelope {
  x402Version: 1;
  scheme: 'escrow-reserve';
  network: 'tachi-signet';
  payload: PaymentHeaderPayload;
}

export function encodePaymentHeader(payload: PaymentHeaderPayload): string {
  const envelope: X402PaymentEnvelope = {
    x402Version: 1,
    scheme: 'escrow-reserve',
    network: 'tachi-signet',
    payload,
  };
  return Buffer.from(JSON.stringify(envelope), 'utf8').toString('base64');
}

export function decodePaymentHeader(headerValue: string): X402PaymentEnvelope {
  let parsed: X402PaymentEnvelope;
  try {
    const json = Buffer.from(headerValue.trim(), 'base64').toString('utf8');
    parsed = JSON.parse(json) as X402PaymentEnvelope;
  } catch {
    throw Error('Invalid X-PAYMENT header: expected base64-encoded JSON');
  }
  if (
    !parsed ||
    parsed.x402Version !== 1 ||
    parsed.scheme !== 'escrow-reserve' ||
    parsed.network !== 'tachi-signet' ||
    !parsed.payload ||
    typeof parsed.payload.reserveTx !== 'string' ||
    !parsed.payload.reserveTx ||
    !/^\d+$/.test(String(parsed.payload.runId ?? '')) ||
    !/^\d+$/.test(String(parsed.payload.sessionId ?? '')) ||
    !BYTES32_RE.test(String(parsed.payload.quoteHash ?? '')) ||
    typeof parsed.payload.jobId !== 'string' ||
    !parsed.payload.jobId
  ) {
    throw Error('Invalid X-PAYMENT payload fields');
  }
  return parsed;
}
