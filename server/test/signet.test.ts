import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { encodeAbiParameters, encodeEventTopics, zeroAddress, type Hex } from 'viem';
import {
  checkGuardDeploy,
  checkGuardTx,
  checkMint,
  guardAbi,
  tokenAbi,
  verifyGuardDeploy,
  verifyGuardTx,
  verifyRuntimeBytecode,
  type GuardDeployProof,
  type MintProof,
} from '../src/signet.ts';
const recipient: Hex = '0x1111111111111111111111111111111111111111';
const contract: Hex = '0x2222222222222222222222222222222222222222';
const lab: Hex = '0x3333333333333333333333333333333333333333';
const guardAddr: Hex = '0x4444444444444444444444444444444444444444';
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

test('runtime bytecode verification allows immutable substitutions and rejects code tampering', async () => {
  const artifact = JSON.parse(await readFile(new URL('../../contracts/artifacts/SessionGuard.json', import.meta.url), 'utf8')) as {
    deployedBytecode: Hex;
    immutableReferences: Record<string, Array<{ start: number; length: number }>>;
  };
  const bytes = Buffer.from(artifact.deployedBytecode.slice(2), 'hex');
  for (const ranges of Object.values(artifact.immutableReferences)) {
    for (const r of ranges) {
      bytes.fill(0xab, r.start, r.start + r.length);
    }
  }
  const withImmutables: Hex = `0x${bytes.toString('hex')}`;
  verifyRuntimeBytecode(withImmutables, artifact.deployedBytecode, artifact.immutableReferences);
  bytes[0] = bytes[0] ^ 0xff;
  assert.throws(() => verifyRuntimeBytecode(`0x${bytes.toString('hex')}`, artifact.deployedBytecode, artifact.immutableReferences), /runtime bytecode/i);
  assert.throws(() => verifyRuntimeBytecode('0x6000', artifact.deployedBytecode, artifact.immutableReferences), /runtime bytecode/i);
});

test('guard deployment check validates committed receipt, immutables, reads, and strips private fields', async () => {
  const artifact = JSON.parse(await readFile(new URL('../../contracts/artifacts/SessionGuard.json', import.meta.url), 'utf8')) as {
    deployedBytecode: Hex;
  };
  const deployProof: GuardDeployProof = { contract: guardAddr, hash: '0xdep', token: contract, lab, leaseDuration: '180' };
  const deployReceipt = { status: 1 as const, gas_used: 823088, contract_address: guardAddr, from: lab, logs: [] };
  const live = { token: contract, lab, leaseDuration: 180n };
  const checked = checkGuardDeploy({ ...deployProof, hex: 'secret', data: '0xdead', pubKey: 'aa' } as GuardDeployProof, deployReceipt, 'committed', artifact.deployedBytecode, live);
  assert.equal(checked.contract, guardAddr);
  assert.equal(checked.leaseDuration, '180');
  assert.equal('hex' in checked, false);
  assert.equal('data' in checked, false);
  assert.equal('pubKey' in checked, false);
  assert.throws(() => checkGuardDeploy(deployProof, deployReceipt, 'pending', artifact.deployedBytecode, live), /pending reconciliation/);
  assert.throws(() => checkGuardDeploy(deployProof, { ...deployReceipt, status: 0 }, 'committed', artifact.deployedBytecode, live), /failed/i);
  assert.throws(() => checkGuardDeploy(deployProof, { ...deployReceipt, contract_address: recipient }, 'committed', artifact.deployedBytecode, live), /contract address/i);
  assert.throws(() => checkGuardDeploy(deployProof, deployReceipt, 'committed', artifact.deployedBytecode, { ...live, leaseDuration: 120n }), /leaseDuration/i);
  assert.throws(() => checkGuardDeploy(deployProof, deployReceipt, 'committed', artifact.deployedBytecode, { ...live, lab: recipient }), /lab\(\)/i);
  assert.throws(() => checkGuardDeploy(deployProof, deployReceipt, 'committed', artifact.deployedBytecode, { ...live, token: recipient }), /token\(\)/i);
});

test('guard tx verification enforces network, committed status, sender, contract, and decodes events', async () => {
  const sessionTopics = encodeEventTopics({ abi: guardAbi, eventName: 'SessionOpened', args: { sessionId: 1n, buyer: recipient } }) as string[];
  const sessionData = encodeAbiParameters([{ type: 'uint128' }, { type: 'uint64' }], [60000n, 2000000000n]);
  const txReceipt = { status: 1 as const, gas_used: 120000, from: recipient, to: guardAddr, logs: [{ address: guardAddr, topics: sessionTopics, data: sessionData }] };
  const ok = checkGuardTx({ hash: '0xtx1', contract: guardAddr, sender: recipient }, txReceipt, 'committed');
  assert.equal(ok.events.length, 1);
  assert.equal(ok.events[0].eventName, 'SessionOpened');
  assert.doesNotThrow(() => JSON.stringify(ok));
  assert.throws(() => checkGuardTx({ hash: '0xtx1', contract: guardAddr, sender: lab }, txReceipt, 'committed'), /sender/i);
  assert.throws(() => checkGuardTx({ hash: '0xtx1', contract: recipient, sender: recipient }, txReceipt, 'committed'), /contract/i);
  assert.throws(() => checkGuardTx({ hash: '0xtx1', contract: guardAddr, sender: recipient }, { ...txReceipt, status: 0 }, 'committed'), /failed/i);
  assert.throws(() => checkGuardTx({ hash: '0xtx1', contract: guardAddr, sender: recipient }, txReceipt, 'pending'), /pending reconciliation/i);

  const wrongNetClient = {
    getNodeInfo: async () => ({ network: 'mainnet', chain_id: 'mainnet', evm_chain_id: 1, latest_block_height: 1 }),
  };
  await assert.rejects(verifyGuardTx(wrongNetClient as never, { hash: '0xtx1', contract: guardAddr }), /Wrong network/);

  const unknownTxClient = {
    getNodeInfo: async () => ({ network: 'tachi-signet-1', chain_id: 'tachi-signet-1', evm_chain_id: 1413695561, latest_block_height: 1 }),
    getTransaction: async () => { throw Error('404 not found'); },
    getEvmReceipt: async () => { throw Error('404 not found'); },
  };
  await assert.rejects(verifyGuardTx(unknownTxClient as never, { hash: '0xmissing', contract: guardAddr }), /Unknown or unavailable/i);
  await assert.rejects(verifyGuardDeploy(unknownTxClient as never, { contract: guardAddr, hash: '0xmissing', token: contract, lab, leaseDuration: '180' }), /Unknown or unavailable/i);
});
