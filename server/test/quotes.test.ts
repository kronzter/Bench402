import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { encodeQuote, hashQuote, quoteTypeHash } from '../src/quotes.ts';
test('TypeScript encoding matches cast and Solidity fixed vector', async () => {
  const vector = JSON.parse(await readFile(new URL('../../contracts/artifacts/quote-vector.json', import.meta.url), 'utf8'));
  const quote = { ...vector.quote, sessionId: BigInt(vector.quote.sessionId), amount: BigInt(vector.quote.amount), expiresAt: BigInt(vector.quote.expiresAt) };
  assert.equal(quoteTypeHash, vector.typeHash);
  assert.equal(encodeQuote(BigInt(vector.chainId), vector.guard, quote), vector.abiEncoded);
  assert.equal(hashQuote(BigInt(vector.chainId), vector.guard, quote), vector.quoteHash);
});
