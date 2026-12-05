import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { keccak256, toHex } from 'viem';
import { encodeQuote, hashQuote, quoteTypeHash, type Quote } from '../src/quotes.ts';
import {
  BLE_ADV_AMOUNT,
  BLE_ADV_EXPECTED_NAME,
  BLE_ADV_PARAMS,
  BLE_ADV_PARAMS_HASH,
  BLE_ADV_RECIPE_ID,
  BLE_ADV_WINDOW_MS,
  build402Envelope,
  buildBleAdvQuote,
  decodePaymentHeader,
  encodePaymentHeader,
  verify402EnvelopeAgainstQuote,
} from '../src/runs-protocol.ts';

test('TypeScript encoding matches cast and Solidity fixed vector', async () => {
  const vector = JSON.parse(await readFile(new URL('../../contracts/artifacts/quote-vector.json', import.meta.url), 'utf8'));
  const quote = { ...vector.quote, sessionId: BigInt(vector.quote.sessionId), amount: BigInt(vector.quote.amount), expiresAt: BigInt(vector.quote.expiresAt) };
  assert.equal(quoteTypeHash, vector.typeHash);
  assert.equal(encodeQuote(BigInt(vector.chainId), vector.guard, quote), vector.abiEncoded);
  assert.equal(hashQuote(BigInt(vector.chainId), vector.guard, quote), vector.quoteHash);
});

test('quote hash changes on every single-field mutation and matches ble.adv conventions', () => {
  const chainId = 1413695561n;
  const guard = '0xef65be3595288ea84e261c83da91c860bc411094' as const;
  const buyer = '0x791dac27b928c6e5d44aed88e1e47521a16f1eb4' as const;
  const payee = '0x588311914d94e9dbef6e4d63961899ac8804dd37' as const;
  const sha = '517025618dc1329f5cef76d0f81ad21e9f6be087c8cf39beeace1585bb06d58c';
  const built = buildBleAdvQuote({
    chainId,
    guard,
    quoteId: `0x${'11'.repeat(32)}`,
    sessionId: 1n,
    buyer,
    jobId: 'p2-m3-test-01',
    firmwareSha256: sha,
    expiresAt: 1796504000n,
    payee,
  });

  assert.equal(built.quote.recipeId, BLE_ADV_RECIPE_ID);
  assert.equal(built.quote.amount, BLE_ADV_AMOUNT);
  assert.equal(BLE_ADV_PARAMS, `${BLE_ADV_EXPECTED_NAME}:${BLE_ADV_WINDOW_MS}`);
  assert.equal(built.quote.paramsHash, BLE_ADV_PARAMS_HASH);
  assert.equal(built.quote.jobId, keccak256(toHex('p2-m3-test-01')));
  assert.equal(built.quote.firmwareHash, `0x${sha}`);

  const baseHash = built.quoteHash;
  const mutations: Array<Partial<Quote> & { _chainId?: bigint; _guard?: `0x${string}` }> = [
    { _chainId: 31337n },
    { _guard: payee },
    { quoteId: `0x${'22'.repeat(32)}` },
    { sessionId: 2n },
    { buyer: payee },
    { jobId: keccak256(toHex('p2-m3-test-02')) },
    { firmwareHash: `0x${'aa'.repeat(32)}` },
    { recipeId: 2 },
    { paramsHash: keccak256(toHex('OtherName:5000')) },
    { amount: 20001n },
    { expiresAt: 1796504001n },
    { payee: buyer },
  ];
  for (const m of mutations) {
    const mutated: Quote = { ...built.quote, ...m };
    const h = hashQuote(m._chainId ?? chainId, m._guard ?? guard, mutated);
    assert.notEqual(h, baseHash);
  }
});

test('v1 402 escrow-reserve envelope and X-PAYMENT header round-trip and reject mutations', () => {
  const chainId = 1413695561n;
  const guard = '0xef65be3595288ea84e261c83da91c860bc411094' as const;
  const token = '0x1a5bb9e9a5bbafc2798252174244488252ec132e' as const;
  const buyer = '0x791dac27b928c6e5d44aed88e1e47521a16f1eb4' as const;
  const payee = '0x588311914d94e9dbef6e4d63961899ac8804dd37' as const;
  const sha = '517025618dc1329f5cef76d0f81ad21e9f6be087c8cf39beeace1585bb06d58c';
  const built = buildBleAdvQuote({
    chainId,
    guard,
    quoteId: `0x${'11'.repeat(32)}`,
    sessionId: 1n,
    buyer,
    jobId: 'p2-m3-test-01',
    firmwareSha256: sha,
    expiresAt: 1796504000n,
    payee,
  });
  const envelope = build402Envelope({
    source: 'hardware',
    resource: 'https://bench402.kronzter.dev/runs',
    token,
    guard,
    chainId,
    jobId: 'p2-m3-test-01',
    firmwareSha256: sha,
    quote: built.quote,
    quoteHash: built.quoteHash,
    maxTimeoutSeconds: 120,
  });
  const verified = verify402EnvelopeAgainstQuote(envelope, {
    expectedResource: 'https://bench402.kronzter.dev/runs',
    expectedPayee: payee,
    expectedToken: token,
    expectedGuard: guard,
    expectedChainId: chainId,
    expectedBuyer: buyer,
    expectedSessionId: 1n,
    expectedJobId: 'p2-m3-test-01',
    expectedFirmwareSha256: sha,
    expectedName: 'LabSensor',
    currentChainTime: 1796503800n,
  });
  assert.equal(verified.quoteHash, built.quoteHash);

  const tampered = structuredClone(envelope);
  tampered.accepts[0].payTo = buyer;
  assert.throws(() => verify402EnvelopeAgainstQuote(tampered, {
    expectedResource: 'https://bench402.kronzter.dev/runs',
    expectedPayee: payee,
    expectedToken: token,
    expectedGuard: guard,
    expectedChainId: chainId,
    expectedBuyer: buyer,
    expectedSessionId: 1n,
    expectedJobId: 'p2-m3-test-01',
    expectedFirmwareSha256: sha,
    expectedName: 'LabSensor',
    currentChainTime: 1796503800n,
  }), /payee/i);

  const header = encodePaymentHeader({
    reserveTx: '0x' + 'ab'.repeat(32),
    runId: '1',
    sessionId: '1',
    quoteHash: built.quoteHash,
    jobId: 'p2-m3-test-01',
  });
  const decoded = decodePaymentHeader(header);
  assert.equal(decoded.payload.runId, '1');
  assert.equal(decoded.payload.jobId, 'p2-m3-test-01');
  assert.throws(() => decodePaymentHeader('not-base64-json'), /X-PAYMENT/i);
});
