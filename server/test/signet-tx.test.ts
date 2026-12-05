import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { schnorr } from '@noble/curves/secp256k1.js';
import { contractAddress, evmAddressFromPubKey } from '@tachibtc/tachi-sdk-ts';
import { encodeDeployData, toFunctionSelector, type Hex } from 'viem';
import { guardAbi, guardBytecode, guardDeployedBytecode } from '../src/signet.ts';
import {
  estimateSignetTx,
  executeSignetWrite,
  loadSignerFromFile,
  reconcileSignetOperation,
} from '../src/signet-tx.ts';

function makeTempSigner() {
  const priv = Uint8Array.from(Buffer.from('11'.repeat(32), 'hex'));
  const pubKey = Buffer.from(schnorr.getPublicKey(priv)).toString('hex');
  const sender = evmAddressFromPubKey(pubKey) as Hex;
  return { privHex: Buffer.from(priv).toString('hex'), pubKey, sender };
}

function makeFakeClient(overrides: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const token = '0x1111111111111111111111111111111111111111' as Hex;
  const lab = '0x2222222222222222222222222222222222222222' as Hex;
  return {
    calls,
    client: {
      getNodeInfo: async () => ({ network: 'tachi-signet-1', chain_id: 'tachi-signet-1', evm_chain_id: 1413695561, latest_block_height: 100 }),
      evmCall: async (req: { to?: string; data: string }) => {
        calls.push(`evmCall:${req.to ?? 'deploy'}`);
        return { status: 1, gas_used: 800000, return_data: '0x' };
      },
      getAddressVtxos: async () => ({ vtxos: [{ id: 'aa'.repeat(32), amount: 2_000_000, spent: false, locked: false }] }),
      getEvmNonce: async () => 7n,
      sendEvmTx: async () => {
        calls.push('sendEvmTx');
        return { result: { code: 0 } };
      },
      getTransaction: async () => ({ state: 'committed' }),
      getEvmReceipt: async () => ({ status: 1, gas_used: 800000, contract_address: lab, logs: [] }),
      getEvmCode: async () => ({ code: guardDeployedBytecode }),
      token,
      lab,
      ...overrides,
    },
  };
}

test('loadSignerFromFile verifies expected sender and rejects wrong sender', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bench402-signer-'));
  try {
    const signer = makeTempSigner();
    const keyFile = join(dir, 'signer.key');
    await writeFile(keyFile, signer.privHex + '\n', { mode: 0o600 });
    const loaded = await loadSignerFromFile(keyFile, signer.sender);
    assert.equal(loaded.sender.toLowerCase(), signer.sender.toLowerCase());
    assert.equal(loaded.pubKey, signer.pubKey);
    await assert.rejects(
      loadSignerFromFile(keyFile, '0x9999999999999999999999999999999999999999'),
      /Signer identity mismatch/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('estimateSignetTx rejects wrong network, failed simulation, >1M gas ceiling, and insufficient gas', async () => {
  const signer = makeTempSigner();
  const data = encodeDeployData({ abi: guardAbi, bytecode: guardBytecode, args: ['0x1111111111111111111111111111111111111111', signer.sender, 180n] });

  await assert.rejects(
    estimateSignetTx(makeFakeClient({ getNodeInfo: async () => ({ network: 'wrong', chain_id: 'wrong', evm_chain_id: 1, latest_block_height: 1 }) }).client as never, {
      from: signer.sender,
      pubKey: signer.pubKey,
      data,
    }),
    /Wrong network/,
  );

  await assert.rejects(
    estimateSignetTx(makeFakeClient({ evmCall: async () => ({ status: 0, gas_used: 50000, return_data: '0x' }) }).client as never, {
      from: signer.sender,
      pubKey: signer.pubKey,
      data,
    }),
    /Simulation failed/,
  );

  await assert.rejects(
    estimateSignetTx(makeFakeClient({ evmCall: async () => ({ status: 1, gas_used: 900000, return_data: '0x' }) }).client as never, {
      from: signer.sender,
      pubKey: signer.pubKey,
      data,
    }),
    /1,000,000|limit/i,
  );

  await assert.rejects(
    estimateSignetTx(makeFakeClient({ getAddressVtxos: async () => ({ vtxos: [{ id: 'v1', amount: 100, spent: false, locked: false }] }) }).client as never, {
      from: signer.sender,
      pubKey: signer.pubKey,
      data,
    }),
    /Insufficient spendable VTXOs/,
  );
});

test('executeSignetWrite persists intent+signed before send, blocks restart until reconciled, and handles failed execution', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bench402-ops-'));
  try {
    const signerInfo = makeTempSigner();
    const keyFile = join(dir, 'signer.key');
    await writeFile(keyFile, signerInfo.privHex, { mode: 0o600 });
    const signer = await loadSignerFromFile(keyFile, signerInfo.sender);
    const opsDir = join(dir, 'ops');
    const token = '0x1111111111111111111111111111111111111111' as Hex;
    const data = encodeDeployData({ abi: guardAbi, bytecode: guardBytecode, args: [token, signer.sender, 180n] });
    const expectedGuard = contractAddress(signer.sender, 7n) as Hex;

    // 1) Failed execution keeps operation unresolved and does not write .complete.json
    const failedClient = makeFakeClient({
      getEvmReceipt: async () => ({ status: 0, gas_used: 120000, contract_address: expectedGuard, logs: [] }),
    });
    await assert.rejects(
      executeSignetWrite({
        client: failedClient.client as never,
        signer,
        operationsDir: opsDir,
        mode: 'deploy-guard',
        operationId: 'op-fail',
        data,
        metadata: { token, lab: signer.sender, leaseDuration: '180' },
        pollAttempts: 1,
        pollIntervalMs: 1,
        verifyCommitted: async () => ({ ok: true }),
      }),
      /execution failed/i,
    );
    await assert.rejects(readFile(join(opsDir, 'op-fail.complete.json'), 'utf8'), /ENOENT/);
    // Clean op-fail dir for next scenario
    await rm(opsDir, { recursive: true, force: true });

    // 2) Restart after send: tx initially pending -> throws pending, next write blocked, reconcile completes it without rebroadcasting
    let state = 'pending';
    const pendingThenCommitted = makeFakeClient({
      getTransaction: async () => ({ state }),
      getEvmReceipt: async () => state === 'pending'
        ? (() => { throw Error('not yet committed'); })()
        : { status: 1, gas_used: 823088, contract_address: expectedGuard, from: signer.sender, logs: [] },
      evmCall: async (req: { to?: string; data: string }) => {
        if (!req.to) return { status: 1, gas_used: 823088, return_data: '0x' };
        // guardRead calls for token(), lab(), leaseDuration()
        const selector = req.data.slice(0, 10).toLowerCase();
        if (selector === toFunctionSelector('function token() view returns (address)').toLowerCase()) {
          return { status: 1, gas_used: 5000, return_data: '0x0000000000000000000000001111111111111111111111111111111111111111' };
        }
        if (selector === toFunctionSelector('function lab() view returns (address)').toLowerCase()) {
          return { status: 1, gas_used: 5000, return_data: `0x000000000000000000000000${signer.sender.slice(2).toLowerCase()}` };
        }
        if (selector === toFunctionSelector('function leaseDuration() view returns (uint64)').toLowerCase()) {
          return { status: 1, gas_used: 5000, return_data: '0x00000000000000000000000000000000000000000000000000000000000000b4' };
        }
        throw Error(`Unexpected selector ${selector}`);
      },
    });

    await assert.rejects(
      executeSignetWrite({
        client: pendingThenCommitted.client as never,
        signer,
        operationsDir: opsDir,
        mode: 'deploy-guard',
        operationId: 'op-pending',
        data,
        metadata: { token, lab: signer.sender, leaseDuration: '180' },
        pollAttempts: 1,
        pollIntervalMs: 1,
        verifyCommitted: async () => ({ ok: true }),
      }),
      /Pending/,
    );

    // Competing / restarted write MUST fail closed before any broadcast
    const sendCountBeforeRetry = pendingThenCommitted.calls.filter(c => c === 'sendEvmTx').length;
    assert.equal(sendCountBeforeRetry, 1);
    await assert.rejects(
      executeSignetWrite({
        client: pendingThenCommitted.client as never,
        signer,
        operationsDir: opsDir,
        mode: 'deploy-guard',
        operationId: 'op-second',
        data,
        metadata: { token, lab: signer.sender, leaseDuration: '180' },
        pollAttempts: 1,
        pollIntervalMs: 1,
        verifyCommitted: async () => ({ ok: true }),
      }),
      /Unresolved operation op-pending/,
    );
    assert.equal(pendingThenCommitted.calls.filter(c => c === 'sendEvmTx').length, 1);

    // Reconcile while still pending stays open
    await assert.rejects(
      reconcileSignetOperation(pendingThenCommitted.client as never, join(opsDir, 'op-pending.signed.json')),
      /pending/i,
    );

    // Commit arrives -> reconcile completes without sending again and unblocks signer
    state = 'committed';
    const proof = await reconcileSignetOperation(pendingThenCommitted.client as never, join(opsDir, 'op-pending.signed.json')) as { contract: string; leaseDuration: string };
    assert.equal(proof.contract.toLowerCase(), expectedGuard.toLowerCase());
    assert.equal(proof.leaseDuration, '180');
    assert.equal(pendingThenCommitted.calls.filter(c => c === 'sendEvmTx').length, 1);

    // Re-running executeSignetWrite with same operationId + matching terms idempotently returns verified proof without resending
    const idempotentProof = await executeSignetWrite({
      client: pendingThenCommitted.client as never,
      signer,
      operationsDir: opsDir,
      mode: 'deploy-guard',
      operationId: 'op-pending',
      data,
      metadata: { token, lab: signer.sender, leaseDuration: '180' },
      pollAttempts: 1,
      pollIntervalMs: 1,
      verifyCommitted: async ({ hash }) => ({ reused: true, hash }),
    });
    assert.equal(idempotentProof.reused, true);
    assert.equal(pendingThenCommitted.calls.filter(c => c === 'sendEvmTx').length, 1);

    // Re-using same operationId with changed calldata must still reject
    const changedData = encodeDeployData({ abi: guardAbi, bytecode: guardBytecode, args: [token, signer.sender, 240n] });
    await assert.rejects(
      executeSignetWrite({
        client: pendingThenCommitted.client as never,
        signer,
        operationsDir: opsDir,
        mode: 'deploy-guard',
        operationId: 'op-pending',
        data: changedData,
        metadata: { token, lab: signer.sender, leaseDuration: '240' },
        pollAttempts: 1,
        pollIntervalMs: 1,
        verifyCommitted: async () => ({ reused: false }),
      }),
      /conflict|mismatch/i,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
