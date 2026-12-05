// Signer-only CLI: never import from status service, browser or model tools.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { schnorr } from '@noble/curves/secp256k1.js';
import { buildCallTx, buildDeployTx, signEVMTx, evmTxHash, evmTxHex, evmAddressFromPubKey, maxGasFeeSats, contractAddress } from '@tachibtc/tachi-sdk-ts';
import { encodeDeployData, encodeFunctionData, isAddress, type Abi, type Hex } from 'viem';
import { client, verifyNetwork, tokenRead, tokenAbi, verifyMint } from './signet.ts';
import { assertNoUnresolved, durableCreate, withSignerLock } from './operations.ts';
try {
  const [mode, ...args] = process.argv.slice(2);
  if (!['deploy', 'mint'].includes(mode) || !process.env.TACHI_SIGNER_FILE || !process.env.TACHI_EXPECTED_SENDER) throw Error('Set local TACHI_SIGNER_FILE and public TACHI_EXPECTED_SENDER; use deploy or mint <contract> <recipient>');
  const key = Uint8Array.from(Buffer.from((await readFile(process.env.TACHI_SIGNER_FILE, 'utf8')).trim().replace(/^0x/, ''), 'hex'));
  const pubKey = Buffer.from(schnorr.getPublicKey(key)).toString('hex');
  const sender = evmAddressFromPubKey(pubKey);
  if (sender.toLowerCase() !== process.env.TACHI_EXPECTED_SENDER.toLowerCase()) throw Error('Signer identity mismatch');
  const c = client();
  const network = await verifyNetwork(c);
  const root = process.env.TACHI_OPERATIONS_DIR ?? '.operations';
  await withSignerLock(root, pubKey, async () => {
    await assertNoUnresolved(root, pubKey);
    const operationId = randomUUID();
    let data: Hex, before: string | undefined;
    const [contract, recipient] = args;
    if (mode === 'deploy') {
      const artifact = JSON.parse(await readFile(new URL('../../contracts/artifacts/TestUSD.json', import.meta.url), 'utf8')) as { abi: Abi; bytecode: Hex };
      data = encodeDeployData({ abi: artifact.abi, bytecode: artifact.bytecode, args: [sender] });
    } else {
      if (!isAddress(contract) || !isAddress(recipient)) throw Error('Mint requires contract and recipient EVM addresses');
      if (await tokenRead(c, contract, 'decimals') !== 6n) throw Error('Wrong token decimals');
      before = (await tokenRead(c, contract, 'balanceOf', recipient)).toString();
      data = encodeFunctionData({ abi: tokenAbi, functionName: 'mint', args: [recipient, 60000n] });
    }
    const terms = { operationId, mode, pubKey, sender, contract, recipient, before, amount: '60000', data, network, createdAt: new Date().toISOString() };
    await durableCreate(join(root, `${operationId}.intent.json`), terms);
    const sim = await c.evmCall({ from: sender, ...(mode === 'mint' ? { to: contract } : {}), data });
    if (sim.status !== 1) throw Error('Simulation failed; operation remains open for review');
    const gasLimit = BigInt(Math.ceil(sim.gas_used * 1.2));
    if (gasLimit <= 0n || gasLimit > 1000000n) throw Error('Estimated gas exceeds Signet transaction limit');
    const { vtxos } = await c.getAddressVtxos(pubKey);
    const coins = vtxos.filter(v => !v.spent && !v.locked);
    const total = coins.reduce((sum, v) => { if (!Number.isSafeInteger(v.amount)) throw Error('Unsafe VTXO amount'); return sum + BigInt(v.amount); }, 0n);
    const fee = maxGasFeeSats({ gasLimit, gasPrice: 1n });
    if (total <= fee) throw Error('Insufficient spendable VTXOs for estimated gas');
    const nonce = await c.getEvmNonce(pubKey);
    const common = { inputs: coins.map(v => v.id), outputs: [{ owner: pubKey, amount: total - fee }], pubKey, nonce, gasLimit, gasPrice: 1n };
    const signed = await signEVMTx(mode === 'deploy' ? buildDeployTx({ ...common, initCode: data }) : buildCallTx({ ...common, to: contract, data }), h => schnorr.sign(h, key));
    const hash = await evmTxHash(signed);
    await durableCreate(join(root, `${operationId}.signed.json`), { ...terms, hash, hex: evmTxHex(signed), nonce: nonce.toString(), gasLimit: gasLimit.toString(), maxFeeSats: fee.toString(), predictedContract: mode === 'deploy' ? contractAddress(sender, nonce) : undefined });
    console.log(JSON.stringify({ operationId, hash, gasLimit: gasLimit.toString(), maxFeeSats: fee.toString(), status: 'signed-persisted' }));
    // No automatic rebroadcast. A lost response keeps the original hash open for reconciliation.
    const sent = await c.sendEvmTx(signed);
    const result = sent.result as { code?: number };
    if (result.code !== 0) throw Error('Broadcast rejected; reconcile original hash');
    for (let i = 0; i < 30; i++) {
      let receipt, tx;
      try { [receipt, tx] = await Promise.all([c.getEvmReceipt(hash), c.getTransaction(hash)]); } catch { /* keep pending */ }
      if (receipt && tx?.state === 'committed') {
        if (receipt.status !== 1) throw Error('Committed execution failed; preserve operation for review');
        let proof;
        if (mode === 'deploy') {
          const address = receipt.contract_address;
          if (!address || address.toLowerCase() !== contractAddress(sender, nonce).toLowerCase() || (await c.getEvmCode(address)).code === '0x') throw Error('Deployment address/runtime mismatch');
          proof = { operationId, hash, contract: address, receipt, state: tx.state, checkedAt: new Date().toISOString(), explorer: `https://signet.tachibtcscan.com/tx/${hash}` };
        } else proof = await verifyMint(client(), { contract: contract as Hex, recipient: recipient as Hex, hash, before: before!, amount: '60000' });
        await durableCreate(join(root, `${operationId}.complete.json`), proof);
        console.log(JSON.stringify(proof, null, 2)); return;
      }
      await new Promise(r => setTimeout(r, 1000));
    }
    throw Error('Pending: reconcile original hash; do not create another mint');
  });
} catch { console.error('Signet write incomplete. Inspect the local operation journal and reconcile its original hash with signet:reconcile. Check signer identity, funding, simulation and network. No secret or RPC error is printed.'); process.exitCode = 1; }
