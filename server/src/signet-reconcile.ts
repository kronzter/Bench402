import { readFile } from 'node:fs/promises';
import { resolve, dirname, basename, join } from 'node:path';
import { contractAddress } from '@tachibtc/tachi-sdk-ts';
import { client, verifyMint, verifyNetwork } from './signet.ts';
import { durableCreate, withSignerLock } from './operations.ts';
try {
  const path = resolve(process.argv[2] ?? '');
  if (!path.endsWith('.signed.json')) throw Error('Pass the original local .signed.json journal file');
  const op = JSON.parse(await readFile(path, 'utf8'));
  const c = client(); await verifyNetwork(c);
  await withSignerLock(dirname(path), op.pubKey, async () => {
    // Read only: no re-signing and no rebroadcast, even if the original hash is unknown.
    const [tx, receipt] = await Promise.all([c.getTransaction(op.hash), c.getEvmReceipt(op.hash)]);
    if (tx.state !== 'committed') throw Error('Original transaction remains pending');
    if (receipt.status !== 1) throw Error('Original execution failed: review fee and inputs before retiring operation');
    let proof;
    if (op.mode === 'mint') proof = await verifyMint(client(), op);
    else {
      const address = receipt.contract_address;
      if (!address || address.toLowerCase() !== contractAddress(op.sender, BigInt(op.nonce)).toLowerCase() || (await c.getEvmCode(address)).code === '0x') throw Error('Deployment mismatch');
      proof = { operationId: op.operationId, hash: op.hash, contract: address, receipt, state: tx.state, checkedAt: new Date().toISOString() };
    }
    const output = join(dirname(path), basename(path).replace('.signed.json', '.complete.json'));
    try { await durableCreate(output, proof); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
    console.log(JSON.stringify(proof, null, 2));
  });
} catch { console.error('Reconciliation incomplete: original hash may be pending, failed, unavailable, or state changed. Keep operation open; never mint again automatically.'); process.exitCode = 1; }
