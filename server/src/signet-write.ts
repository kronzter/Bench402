// Signer-only CLI: never import from status service, browser or model tools.
import { contractAddress } from '@tachibtc/tachi-sdk-ts';
import { encodeDeployData, encodeFunctionData, isAddress, type Hex } from 'viem';
import {
  client,
  guardAbi,
  guardBytecode,
  guardDeployedBytecode,
  tokenAbi,
  tokenFullAbi,
  tokenBytecode,
  tokenRead,
  verifyGuardDeploy,
  verifyMint,
} from './signet.ts';
import { estimateSignetTx, executeSignetWrite, loadSignerFromFile, SIGNET_GAS_CEILING } from './signet-tx.ts';

try {
  const [mode, ...args] = process.argv.slice(2);
  const c = client();

  if (mode === 'estimate-guard') {
    const [token, lab, leaseRaw, pubKeyArg] = args;
    if (!token || !lab || !leaseRaw || !isAddress(token) || !isAddress(lab) || !/^\d+$/.test(leaseRaw)) {
      throw Error('Usage: estimate-guard <token> <lab> <leaseDurationSeconds> [labXOnlyPubKey]');
    }
    const leaseDuration = BigInt(leaseRaw);
    if (leaseDuration <= 0n || leaseDuration > BigInt(365 * 24 * 3600)) {
      throw Error('leaseDuration must be between 1 and 31536000 seconds');
    }
    const data = encodeDeployData({
      abi: guardAbi,
      bytecode: guardBytecode,
      args: [token, lab, leaseDuration],
    });
    const initcodeBytes = (data.length - 2) / 2;
    const runtimeBytes = (guardDeployedBytecode.length - 2) / 2;
    const pubKey = pubKeyArg ?? process.env.LAB_XONLY_PUBLIC_KEY;
    if (!pubKey || !/^[0-9a-fA-F]{64}$/.test(pubKey)) {
      throw Error('Supply lab x-only public key via arg or LAB_XONLY_PUBLIC_KEY');
    }
    const est = await estimateSignetTx(c, { from: lab as Hex, data, pubKey });
    console.log(JSON.stringify({
      mode: 'estimate-guard',
      token,
      lab,
      leaseDuration: leaseDuration.toString(),
      initcodeBytes,
      runtimeBytes,
      initcodeLimitBytes: 49152,
      runtimeLimitBytes: 24576,
      gasUsed: est.gasUsed,
      bufferedGasLimit: est.gasLimit.toString(),
      gasCeiling: SIGNET_GAS_CEILING.toString(),
      withinCeiling: est.gasLimit <= SIGNET_GAS_CEILING,
      maxFeeSats: est.feeSats.toString(),
      spendableSats: est.spendableSats.toString(),
      nonce: est.nonce.toString(),
      predictedContract: contractAddress(lab as Hex, est.nonce),
    }, null, 2));
    process.exit(0);
  }

  if (!['deploy', 'deploy-guard', 'mint'].includes(mode) || !process.env.TACHI_SIGNER_FILE || !process.env.TACHI_EXPECTED_SENDER) {
    throw Error('Set local TACHI_SIGNER_FILE and public TACHI_EXPECTED_SENDER; use deploy, deploy-guard <token> <lab> <leaseDuration>, or mint <contract> <recipient>');
  }

  const signer = await loadSignerFromFile(process.env.TACHI_SIGNER_FILE, process.env.TACHI_EXPECTED_SENDER);
  const root = process.env.TACHI_OPERATIONS_DIR ?? '.operations';

  if (mode === 'deploy') {
    const data = encodeDeployData({ abi: tokenFullAbi, bytecode: tokenBytecode, args: [signer.sender] });
    const proof = await executeSignetWrite({
      client: c,
      signer,
      operationsDir: root,
      mode: 'deploy',
      data,
      onSignedPersisted: info => console.log(JSON.stringify({ ...info, status: 'signed-persisted' })),
      verifyCommitted: async ({ operationId, hash, receipt, state, nonce, sender }) => {
        const address = receipt.contract_address;
        if (!address || address.toLowerCase() !== contractAddress(sender, nonce).toLowerCase() || (await c.getEvmCode(address)).code === '0x') {
          throw Error('Deployment address/runtime mismatch');
        }
        return {
          operationId,
          hash,
          contract: address,
          receipt,
          state,
          checkedAt: new Date().toISOString(),
          explorer: `https://signet.tachibtcscan.com/tx/${hash}`,
        };
      },
    });
    console.log(JSON.stringify(proof, null, 2));
  } else if (mode === 'deploy-guard') {
    const [token, lab, leaseRaw] = args;
    if (!token || !lab || !leaseRaw || !isAddress(token) || !isAddress(lab) || !/^\d+$/.test(leaseRaw)) {
      throw Error('Usage: deploy-guard <token> <lab> <leaseDurationSeconds>');
    }
    const leaseDuration = BigInt(leaseRaw);
    if (leaseDuration <= 0n || leaseDuration > BigInt(365 * 24 * 3600)) {
      throw Error('leaseDuration must be between 1 and 31536000 seconds');
    }
    if (lab.toLowerCase() !== signer.sender.toLowerCase()) {
      throw Error('SessionGuard lab must match expected deployer sender');
    }
    const data = encodeDeployData({
      abi: guardAbi,
      bytecode: guardBytecode,
      args: [token, lab, leaseDuration],
    });
    const proof = await executeSignetWrite({
      client: c,
      signer,
      operationsDir: root,
      mode: 'deploy-guard',
      data,
      metadata: { token, lab, leaseDuration: leaseDuration.toString() },
      pollAttempts: 120,
      onSignedPersisted: info => console.log(JSON.stringify({ ...info, status: 'signed-persisted' })),
      verifyCommitted: async ({ operationId, hash, receipt, nonce, sender }) => {
        const address = receipt.contract_address;
        if (!address || address.toLowerCase() !== contractAddress(sender, nonce).toLowerCase()) {
          throw Error('Deployment address mismatch');
        }
        const verified = await verifyGuardDeploy(c, {
          contract: address as Hex,
          hash,
          token: token as Hex,
          lab: lab as Hex,
          leaseDuration: leaseDuration.toString(),
        });
        return { operationId, ...verified };
      },
    });
    console.log(JSON.stringify(proof, null, 2));
  } else {
    const [contract, recipient] = args;
    if (!isAddress(contract) || !isAddress(recipient)) {
      throw Error('Mint requires contract and recipient EVM addresses');
    }
    if (await tokenRead(c, contract, 'decimals') !== 6n) throw Error('Wrong token decimals');
    const before = (await tokenRead(c, contract, 'balanceOf', recipient)).toString();
    const data = encodeFunctionData({ abi: tokenAbi, functionName: 'mint', args: [recipient, 60000n] });
    const proof = await executeSignetWrite({
      client: c,
      signer,
      operationsDir: root,
      mode: 'mint',
      contract: contract as Hex,
      data,
      metadata: { recipient, before, amount: '60000' },
      onSignedPersisted: info => console.log(JSON.stringify({ ...info, status: 'signed-persisted' })),
      verifyCommitted: async ({ hash }) => verifyMint(client(), {
        contract: contract as Hex,
        recipient: recipient as Hex,
        hash,
        before,
        amount: '60000',
      }),
    });
    console.log(JSON.stringify(proof, null, 2));
  }
} catch {
  console.error('Signet write incomplete. Inspect the local operation journal and reconcile its original hash with signet:reconcile. Check signer identity, funding, simulation and network. No secret or RPC error is printed.');
  process.exitCode = 1;
}
