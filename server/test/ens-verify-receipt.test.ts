import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { encodeAbiParameters, encodeEventTopics, type Hex } from 'viem';
import { guardAbi } from '../src/signet.ts';
import { verifyEnsReceipt, type SignetReceiptVerifierClient } from '../src/ens-verify-receipt.ts';

const PINNED_GUARD = '0xef65be3595288ea84e261c83da91c860bc411094';
const RUN4_EVIDENCE_HASH = '0x8ed0fc0561c181b12e26232c94422174692ea6074703c5bec3a85b33e0bdc55f';
const RUN4_TX_HASH = '340afb56d24e3407bfb8e6eba6951e4bb327111486ac77b2bcc343da6bb5d891';

const RUN4_HIL_RECEIPT = JSON.stringify({
  runId: '4',
  outcome: 'FAIL',
  evidenceHash: RUN4_EVIDENCE_HASH,
  txHash: RUN4_TX_HASH,
});

function makeEnsReader(text: string | null, chainId = 11155111) {
  return {
    getChainId: async () => chainId,
    getEnsText: async ({ key }: { name: string; key: string }) => (key === 'hil.receipt' ? text : null),
  };
}

function makeTachiClient(receipt: Record<string, unknown>, state = 'committed'): SignetReceiptVerifierClient {
  return {
    getNodeInfo: async () => ({
      network: 'tachi-signet-1',
      chain_id: 'tachi-signet-1',
      evm_chain_id: 1413695561,
      latest_block_height: 2105005,
    }),
    getTransaction: async () => ({ state }),
    getEvmReceipt: async () => receipt,
  } as unknown as SignetReceiptVerifierClient;
}

test('verifies recorded Session 7 Run 4 FAIL receipt by ENS child and parent fallback name', async () => {
  const artifact = JSON.parse(
    await readFile(new URL('../../evidence/p2/5/session-7-paid-fail.json', import.meta.url), 'utf8'),
  ) as { txs: { settle: { receipt: Record<string, unknown> } } };

  for (const name of ['r-0004.bench402.eth', 'bench402.eth']) {
    const result = await verifyEnsReceipt(name, {
      ensReader: makeEnsReader(RUN4_HIL_RECEIPT),
      tachiClient: makeTachiClient(artifact.txs.settle.receipt),
    });

    assert.equal(result.name, name);
    assert.equal(result.guard.toLowerCase(), PINNED_GUARD);
    assert.equal(result.runId, '4');
    assert.equal(result.outcome, 'FAIL');
    assert.equal(result.outcomeCode, 2);
    assert.equal(result.evidenceHash.toLowerCase(), RUN4_EVIDENCE_HASH);
    assert.equal(result.txHash, RUN4_TX_HASH);
    assert.equal(result.state, 'committed');
    assert.equal(result.status, 1);
    assert.equal(result.explorer, `https://signet.tachibtcscan.com/tx/${RUN4_TX_HASH}`);
  }
});

test('maps PASS outcome to contract enum value 1 and verifies RunSettled event', async () => {
  const passHash = '0x1cd6378c893ae0d701c2aebb88fd5aa23a5d216ba987a361d8a347b27898cf4c';
  const passTx = '7e0f164823a28958add9a88710110b0b1dc400bd9f7ad218bbac5b54de23c844';
  const topics = encodeEventTopics({ abi: guardAbi, eventName: 'RunSettled', args: { runId: 5n } }) as string[];
  const data = encodeAbiParameters(
    [{ type: 'uint8' }, { type: 'bytes32' }],
    [1, passHash],
  );
  const receipt = {
    status: 1,
    to: PINNED_GUARD,
    gas_used: 50171,
    logs: [{ log_index: 0, address: PINNED_GUARD, topics, data }],
  };

  const result = await verifyEnsReceipt('r-0005.bench402.eth', {
    ensReader: makeEnsReader(JSON.stringify({ runId: '5', outcome: 'PASS', evidenceHash: passHash, txHash: passTx })),
    tachiClient: makeTachiClient(receipt),
  });

  assert.equal(result.outcome, 'PASS');
  assert.equal(result.outcomeCode, 1);
  assert.equal(result.runId, '5');
});

test('rejects receipt whose evidenceHash differs from the on-chain RunSettled event', async () => {
  const artifact = JSON.parse(
    await readFile(new URL('../../evidence/p2/5/session-7-paid-fail.json', import.meta.url), 'utf8'),
  ) as { txs: { settle: { receipt: Record<string, unknown> } } };

  const tamperedReceipt = JSON.stringify({
    runId: '4',
    outcome: 'FAIL',
    evidenceHash: '0x' + 'ff'.repeat(32),
    txHash: RUN4_TX_HASH,
  });

  await assert.rejects(
    verifyEnsReceipt('r-0004.bench402.eth', {
      ensReader: makeEnsReader(tamperedReceipt),
      tachiClient: makeTachiClient(artifact.txs.settle.receipt),
    }),
    /RunSettled/i,
  );
});

test('rejects missing, malformed, wrong-outcome, wrong-guard, or uncommitted proofs', async () => {
  const artifact = JSON.parse(
    await readFile(new URL('../../evidence/p2/5/session-7-paid-fail.json', import.meta.url), 'utf8'),
  ) as { txs: { settle: { receipt: Record<string, unknown> } } };

  const settleReceipt = artifact.txs.settle.receipt;

  const badTexts: Array<[string, string | null, RegExp]> = [
    ['missing hil.receipt', null, /hil\.receipt/i],
    ['non-json hil.receipt', 'not-json', /malformed/i],
    ['zero runId', JSON.stringify({ runId: '0', outcome: 'FAIL', evidenceHash: RUN4_EVIDENCE_HASH, txHash: RUN4_TX_HASH }), /runId/i],
    ['numeric runId', JSON.stringify({ runId: 4, outcome: 'FAIL', evidenceHash: RUN4_EVIDENCE_HASH, txHash: RUN4_TX_HASH }), /runId/i],
    ['invalid outcome', JSON.stringify({ runId: '4', outcome: 'INFRA_ERROR', evidenceHash: RUN4_EVIDENCE_HASH, txHash: RUN4_TX_HASH }), /outcome/i],
    ['unprefixed evidenceHash', JSON.stringify({ runId: '4', outcome: 'FAIL', evidenceHash: RUN4_EVIDENCE_HASH.slice(2), txHash: RUN4_TX_HASH }), /evidenceHash/i],
    ['0x-prefixed txHash', JSON.stringify({ runId: '4', outcome: 'FAIL', evidenceHash: RUN4_EVIDENCE_HASH, txHash: `0x${RUN4_TX_HASH}` }), /txHash/i],
    ['wrong outcome PASS for FAIL event', JSON.stringify({ runId: '4', outcome: 'PASS', evidenceHash: RUN4_EVIDENCE_HASH, txHash: RUN4_TX_HASH }), /RunSettled/i],
  ];

  for (const [label, text, pattern] of badTexts) {
    await assert.rejects(
      verifyEnsReceipt('bench402.eth', {
        ensReader: makeEnsReader(text),
        tachiClient: makeTachiClient(settleReceipt),
      }),
      pattern,
      label,
    );
  }

  await assert.rejects(
    verifyEnsReceipt('bench402.eth', {
      ensReader: makeEnsReader(RUN4_HIL_RECEIPT, 1),
      tachiClient: makeTachiClient(settleReceipt),
    }),
    /Sepolia/i,
  );

  await assert.rejects(
    verifyEnsReceipt('bench402.eth', {
      ensReader: makeEnsReader(RUN4_HIL_RECEIPT),
      tachiClient: makeTachiClient(settleReceipt, 'pending'),
    }),
    /pending/i,
  );

  await assert.rejects(
    verifyEnsReceipt('bench402.eth', {
      ensReader: makeEnsReader(RUN4_HIL_RECEIPT),
      tachiClient: makeTachiClient({ ...settleReceipt, to: '0x1111111111111111111111111111111111111111' }),
    }),
    /contract/i,
  );
});

test('ens:verify-receipt CLI exits nonzero and never prints RPC URL tokens on failure', () => {
  const result = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'src/ens-verify-receipt.ts', 'bench402.eth'],
    {
      cwd: new URL('..', import.meta.url),
      encoding: 'utf8',
      env: {
        ...process.env,
        SEPOLIA_RPC_URL: 'http://127.0.0.1:1/SYNTHETIC_PATH_KEY?token=SYNTHETIC_QUERY_KEY',
      },
    },
  );
  assert.notEqual(result.status, 0);
  assert.ok(result.stderr.trim().length > 0);
  assert.doesNotMatch(result.stdout + result.stderr, /SYNTHETIC_PATH_KEY|SYNTHETIC_QUERY_KEY/);
});
