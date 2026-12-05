import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { durableCreate, withSignerLock, assertNoUnresolved, listSignerOperations, readSignedOperation } from '../src/operations.ts';
test('signer concurrency and unresolved operations fail closed', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bench402-'));
  try {
    await withSignerLock(root, 'test-public-key', async () => {
      await assert.rejects(withSignerLock(root, 'test-public-key', async () => {}), /Signer locked/);
      await durableCreate(join(root, 'op.intent.json'), { operationId: 'op', pubKey: 'test-public-key' });
      await assert.rejects(assertNoUnresolved(root, 'test-public-key'), /Unresolved operation/);
      await durableCreate(join(root, 'op.complete.json'), { hash: 'original', state: 'committed', receipt: { status: 1 } });
      await assertNoUnresolved(root, 'test-public-key');
    });
    await assert.rejects(durableCreate(join(root, 'op.intent.json'), {}), /EEXIST/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('failed serialization cannot leave a completed operation marker', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bench402-'));
  try {
    await durableCreate(join(root, 'op.intent.json'), { operationId: 'op', pubKey: 'key' });
    await assert.rejects(durableCreate(join(root, 'op.complete.json'), { bad: 1n }), /BigInt/);
    await assert.rejects(assertNoUnresolved(root, 'key'), /Unresolved/);
    await durableCreate(join(root, 'op.complete.json'), {});
    await assert.rejects(assertNoUnresolved(root, 'key'), /Unresolved/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('restart after send surfaces pending signed operation and blocks new writes until reconciled', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bench402-'));
  try {
    const pubKey = 'a'.repeat(64);
    await durableCreate(join(root, 'op-1.intent.json'), { operationId: 'op-1', mode: 'deploy-guard', pubKey, sender: '0x1111111111111111111111111111111111111111' });
    await durableCreate(join(root, 'op-1.signed.json'), { operationId: 'op-1', mode: 'deploy-guard', pubKey, sender: '0x1111111111111111111111111111111111111111', hash: 'deadbeef'.repeat(8), nonce: '0' });
    await assert.rejects(assertNoUnresolved(root, pubKey), /Unresolved operation op-1/);
    const ops = await listSignerOperations(root, pubKey);
    assert.equal(ops.length, 1);
    assert.equal(ops[0].operationId, 'op-1');
    assert.equal(ops[0].status, 'signed-pending');
    assert.equal(ops[0].hash, 'deadbeef'.repeat(8));
    const signed = await readSignedOperation(join(root, 'op-1.signed.json'));
    assert.equal(signed.operationId, 'op-1');
    assert.equal(signed.hash, 'deadbeef'.repeat(8));
  } finally { await rm(root, { recursive: true, force: true }); }
});
