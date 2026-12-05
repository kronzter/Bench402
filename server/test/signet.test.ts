import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, encodeEventTopics, zeroAddress, type Hex } from 'viem';
import { checkMint, tokenAbi, type MintProof } from '../src/signet.ts';
const recipient: Hex = '0x1111111111111111111111111111111111111111';
const contract: Hex = '0x2222222222222222222222222222222222222222';
const proof: MintProof = { contract, recipient, hash: 'abc', before: '100', amount: '60000' };
const receipt = { status: 1 as const, gas_used: 50000, logs: [{ address: contract, topics: encodeEventTopics({ abi: tokenAbi, eventName: 'Transfer', args: { from: zeroAddress, to: recipient } }) as string[], data: encodeAbiParameters([{ type: 'uint256' }], [60000n]) }] };
test('committed mint with exact effect and matching event', () => assert.equal(checkMint(proof, receipt, 'committed', 6n, 60100n).after, '60100'));
test('failed execution rejected', () => assert.throws(() => checkMint(proof, { ...receipt, status: 0 }, 'committed', 6n, 60100n), /failed/));
test('wrong recipient rejected', () => assert.throws(() => checkMint({ ...proof, recipient: contract }, receipt, 'committed', 6n, 60100n), /recipient/));
test('pending stays open', () => assert.throws(() => checkMint(proof, receipt, 'pending', 6n, 60100n), /pending reconciliation/));
test('wrong balance or decimals rejected', () => {
  assert.throws(() => checkMint(proof, receipt, 'committed', 18n, 60100n), /six decimals/);
  assert.throws(() => checkMint(proof, receipt, 'committed', 6n, 60000n), /exact/);
});

test('public mint proof never copies private signed-journal fields', () => {
  const privateJournal = { ...proof, hex: 'synthetic-signed-authorization', data: 'private-local-calldata' };
  const result = checkMint(privateJournal, receipt, 'committed', 6n, 60100n);
  assert.equal('hex' in result, false); assert.equal('data' in result, false);
});
