// Signer-only Signet write and reconciliation helpers: never import from public status service or browser code.
import { mkdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import { schnorr } from '@noble/curves/secp256k1.js';
import {
  buildCallTx,
  buildDeployTx,
  contractAddress,
  evmAddressFromPubKey,
  evmTxHash,
  evmTxHex,
  maxGasFeeSats,
  signEVMTx,
  type EVMReceipt,
  type TachiClient,
} from '@tachibtc/tachi-sdk-ts';
import { type Hex } from 'viem';
import { assertNoUnresolved, durableCreate, readSignedOperation, withSignerLock } from './operations.ts';
import {
  verifyGuardDeploy,
  verifyGuardTx,
  verifyMint,
  verifyNetwork,
  type MintProof,
} from './signet.ts';

export const SIGNET_GAS_CEILING = 1_000_000n;

export interface LoadedSigner {
  pubKey: string;
  sender: Hex;
  sign: (hash: Uint8Array) => Uint8Array;
}

export type SignetRpcClient = Pick<
  TachiClient,
  | 'getNodeInfo'
  | 'evmCall'
  | 'getAddressVtxos'
  | 'getEvmNonce'
  | 'sendEvmTx'
  | 'getTransaction'
  | 'getEvmReceipt'
  | 'getEvmCode'
>;

export async function loadSignerFromFile(signerFile: string, expectedSender?: string): Promise<LoadedSigner> {
  const key = Uint8Array.from(Buffer.from((await readFile(signerFile, 'utf8')).trim().replace(/^0x/, ''), 'hex'));
  const pubKey = Buffer.from(schnorr.getPublicKey(key)).toString('hex');
  const sender = evmAddressFromPubKey(pubKey) as Hex;
  if (expectedSender && sender.toLowerCase() !== expectedSender.toLowerCase()) {
    throw Error('Signer identity mismatch');
  }
  return {
    pubKey,
    sender,
    sign: (hash: Uint8Array) => schnorr.sign(hash, key),
  };
}

export async function estimateSignetTx(
  c: Pick<SignetRpcClient, 'getNodeInfo' | 'evmCall' | 'getAddressVtxos' | 'getEvmNonce'>,
  params: {
    from: Hex;
    to?: Hex;
    data: Hex;
    pubKey: string;
    gasCeiling?: bigint;
  },
) {
  const network = await verifyNetwork(c);
  const sim = await c.evmCall({ from: params.from, ...(params.to ? { to: params.to } : {}), data: params.data });
  if (sim.status !== 1) {
    throw Error('Simulation failed; operation remains open for review');
  }
  const ceiling = params.gasCeiling ?? SIGNET_GAS_CEILING;
  const gasLimit = BigInt(Math.ceil(sim.gas_used * 1.2));
  if (gasLimit <= 0n || gasLimit > ceiling) {
    throw Error(`Estimated gas (${gasLimit.toString()}) exceeds Signet transaction limit (${ceiling.toString()})`);
  }
  const { vtxos } = await c.getAddressVtxos(params.pubKey);
  const coins = vtxos.filter(v => !v.spent && !v.locked);
  const total = coins.reduce((sum, v) => {
    if (!Number.isSafeInteger(v.amount)) throw Error('Unsafe VTXO amount');
    return sum + BigInt(v.amount);
  }, 0n);
  const fee = maxGasFeeSats({ gasLimit, gasPrice: 1n });
  if (total <= fee) {
    throw Error('Insufficient spendable VTXOs for estimated gas');
  }
  const nonce = await c.getEvmNonce(params.pubKey);
  return {
    network,
    gasUsed: sim.gas_used,
    gasLimit,
    feeSats: fee,
    spendableSats: total,
    inputIds: coins.map(v => v.id),
    nonce,
  };
}

export interface ExecuteSignetWriteOptions<TProof> {
  client: SignetRpcClient;
  signer: LoadedSigner;
  operationsDir: string;
  mode: 'deploy' | 'mint' | 'deploy-guard' | 'guard-tx';
  operationId?: string;
  contract?: Hex;
  data: Hex;
  metadata?: Record<string, unknown>;
  pollAttempts?: number;
  pollIntervalMs?: number;
  onSignedPersisted?: (info: { operationId: string; hash: string; gasLimit: string; maxFeeSats: string; predictedContract?: string }) => void;
  verifyCommitted: (ctx: {
    operationId: string;
    hash: string;
    receipt: EVMReceipt & { contract_address?: string; from?: string; to?: string };
    state: string;
    nonce: bigint;
    sender: Hex;
    predictedContract?: Hex;
  }) => Promise<TProof>;
}

export async function executeSignetWrite<TProof>(options: ExecuteSignetWriteOptions<TProof>): Promise<TProof> {
  const { client: c, signer, mode, contract, data } = options;
  const root = resolve(options.operationsDir);
  await mkdir(root, { recursive: true, mode: 0o700 });
  const network = await verifyNetwork(c);
  const pollAttempts = options.pollAttempts ?? 60;
  const pollIntervalMs = options.pollIntervalMs ?? 1000;

  return withSignerLock(root, signer.pubKey, async () => {
    await assertNoUnresolved(root, signer.pubKey);
    const operationId = options.operationId ?? randomUUID();
    const readJsonIfExists = async <T>(p: string): Promise<T | null> => {
      try {
        return JSON.parse(await readFile(p, 'utf8')) as T;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw err;
      }
    };
    const intentPath = join(root, `${operationId}.intent.json`);
    const signedPath = join(root, `${operationId}.signed.json`);
    const completePath = join(root, `${operationId}.complete.json`);
    const existingComplete = options.operationId
      ? await readJsonIfExists<{ hash?: string; receipt?: EVMReceipt & { contract_address?: string; from?: string; to?: string } }>(completePath)
      : null;
    if (existingComplete) {
      const existingIntent = await readJsonIfExists<{
        mode?: string;
        pubKey?: string;
        sender?: string;
        contract?: string;
        data?: string;
        network?: { chainId?: number };
      }>(intentPath);
      if (
        !existingIntent ||
        existingIntent.mode !== mode ||
        existingIntent.pubKey !== signer.pubKey ||
        existingIntent.sender?.toLowerCase() !== signer.sender.toLowerCase() ||
        (existingIntent.contract ?? '').toLowerCase() !== (contract ?? '').toLowerCase() ||
        existingIntent.data !== data ||
        existingIntent.network?.chainId !== network.chainId
      ) {
        throw Error(`Operation ${operationId} conflict: completed terms mismatch`);
      }
      const existingSigned = await readSignedOperation(signedPath);
      const receipt =
        existingComplete.receipt ??
        ((await c.getEvmReceipt(existingSigned.hash)) as EVMReceipt & {
          contract_address?: string;
          from?: string;
          to?: string;
        });
      return options.verifyCommitted({
        operationId,
        hash: existingSigned.hash,
        receipt,
        state: 'committed',
        nonce: BigInt(existingSigned.nonce ?? 0),
        sender: signer.sender,
        ...(existingSigned.predictedContract ? { predictedContract: existingSigned.predictedContract as Hex } : {}),
      });
    }

    const terms = {
      operationId,
      mode,
      pubKey: signer.pubKey,
      sender: signer.sender,
      ...(contract ? { contract } : {}),
      ...(options.metadata ?? {}),
      data,
      network,
      createdAt: new Date().toISOString(),
    };
    await durableCreate(intentPath, terms);

    const est = await estimateSignetTx(c, {
      from: signer.sender,
      ...(contract ? { to: contract } : {}),
      data,
      pubKey: signer.pubKey,
    });

    const common = {
      inputs: est.inputIds,
      outputs: [{ owner: signer.pubKey, amount: est.spendableSats - est.feeSats }],
      pubKey: signer.pubKey,
      nonce: est.nonce,
      gasLimit: est.gasLimit,
      gasPrice: 1n,
    };
    const signed = await signEVMTx(
      contract ? buildCallTx({ ...common, to: contract, data }) : buildDeployTx({ ...common, initCode: data }),
      signer.sign,
    );
    const hash = await evmTxHash(signed);
    const predictedContract = contract ? undefined : (contractAddress(signer.sender, est.nonce) as Hex);
    await durableCreate(join(root, `${operationId}.signed.json`), {
      ...terms,
      hash,
      hex: evmTxHex(signed),
      nonce: est.nonce.toString(),
      gasLimit: est.gasLimit.toString(),
      maxFeeSats: est.feeSats.toString(),
      ...(predictedContract ? { predictedContract } : {}),
    });
    options.onSignedPersisted?.({
      operationId,
      hash,
      gasLimit: est.gasLimit.toString(),
      maxFeeSats: est.feeSats.toString(),
      ...(predictedContract ? { predictedContract } : {}),
    });

    // No automatic rebroadcast. A lost response keeps the original hash open for reconciliation.
    const sent = await c.sendEvmTx(signed);
    const result = sent.result as { code?: number };
    if (result.code !== 0) {
      throw Error('Broadcast rejected; reconcile original hash');
    }

    for (let i = 0; i < pollAttempts; i++) {
      let receipt: (EVMReceipt & { contract_address?: string; from?: string; to?: string }) | undefined;
      let tx: { state: string } | undefined;
      try {
        [receipt, tx] = await Promise.all([
          c.getEvmReceipt(hash) as Promise<EVMReceipt & { contract_address?: string; from?: string; to?: string }>,
          c.getTransaction(hash),
        ]);
      } catch {
        // keep pending
      }
      if (receipt && tx?.state === 'committed') {
        if (receipt.status !== 1) {
          throw Error('Committed execution failed; preserve operation for review');
        }
        const proof = await options.verifyCommitted({
          operationId,
          hash,
          receipt,
          state: tx.state,
          nonce: est.nonce,
          sender: signer.sender,
          predictedContract,
        });
        await durableCreate(join(root, `${operationId}.complete.json`), proof);
        return proof;
      }
      if (i + 1 < pollAttempts) {
        await new Promise(r => setTimeout(r, pollIntervalMs));
      }
    }
    throw Error('Pending: reconcile original hash; do not create another transaction');
  });
}

export async function reconcileSignetOperation(
  c: SignetRpcClient,
  signedJsonPath: string,
  expectedPubKey?: string,
) {
  const path = resolve(signedJsonPath);
  if (!path.endsWith('.signed.json')) {
    throw Error('Pass the original local .signed.json journal file');
  }
  const op = await readSignedOperation(path);
  if (expectedPubKey && op.pubKey !== expectedPubKey) {
    throw Error('Signed operation pubKey does not match expected signer');
  }
  await verifyNetwork(c);
  return withSignerLock(dirname(path), op.pubKey, async () => {
    // Read only: no re-signing and no rebroadcast, even if the original hash is unknown.
    let tx: { state: string };
    let receipt: EVMReceipt & { contract_address?: string; from?: string; to?: string };
    try {
      [tx, receipt] = await Promise.all([
        c.getTransaction(op.hash),
        c.getEvmReceipt(op.hash) as Promise<EVMReceipt & { contract_address?: string; from?: string; to?: string }>,
      ]);
    } catch (err) {
      throw Error(`Original transaction remains pending or unknown: ${(err as Error).message}`);
    }
    if (tx.state !== 'committed') {
      throw Error('Original transaction remains pending');
    }
    if (receipt.status !== 1) {
      throw Error('Original execution failed: review fee and inputs before retiring operation');
    }

    let proof: unknown;
    if (op.mode === 'mint') {
      proof = await verifyMint(c as TachiClient, op as unknown as MintProof);
    } else if (op.mode === 'deploy-guard') {
      const address = (receipt.contract_address ?? op.predictedContract) as Hex | undefined;
      if (!address || !op.token || !op.lab || op.leaseDuration === undefined) {
        throw Error('Missing deploy-guard metadata in signed journal');
      }
      const verified = await verifyGuardDeploy(c, {
        contract: address,
        hash: op.hash,
        token: op.token as Hex,
        lab: op.lab as Hex,
        leaseDuration: String(op.leaseDuration),
      });
      proof = { operationId: op.operationId, ...verified };
    } else if (op.mode === 'guard-tx') {
      if (!op.contract) {
        throw Error('Missing guard contract address in signed journal');
      }
      const verified = await verifyGuardTx(c, {
        hash: op.hash,
        contract: op.contract as Hex,
        sender: op.sender as Hex,
      });
      proof = { operationId: op.operationId, ...verified };
    } else {
      const address = receipt.contract_address;
      if (
        !address ||
        op.nonce === undefined ||
        address.toLowerCase() !== contractAddress(op.sender, BigInt(op.nonce)).toLowerCase() ||
        (await c.getEvmCode(address)).code === '0x'
      ) {
        throw Error('Deployment mismatch');
      }
      proof = {
        operationId: op.operationId,
        hash: op.hash,
        contract: address,
        receipt,
        state: tx.state,
        checkedAt: new Date().toISOString(),
        explorer: `https://signet.tachibtcscan.com/tx/${op.hash}`,
      };
    }

    const output = join(dirname(path), basename(path).replace('.signed.json', '.complete.json'));
    try {
      await durableCreate(output, proof);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
    return proof;
  });
}
