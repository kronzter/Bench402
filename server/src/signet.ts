import { TachiClient, EVM_CHAIN_ID } from '@tachibtc/tachi-sdk-ts';
import type { EVMReceipt } from '@tachibtc/tachi-sdk-ts';
import { decodeEventLog, decodeFunctionResult, encodeFunctionData, parseAbi, zeroAddress, type Abi, type Address, type Hex } from 'viem';
import sessionGuardArtifact from '../../contracts/artifacts/SessionGuard.json' with { type: 'json' };
import testUsdArtifact from '../../contracts/artifacts/TestUSD.json' with { type: 'json' };
export const SIGNET_RPC = 'https://rpc-signet.tachibtc.com';
export const tokenAbi = parseAbi([
  'function decimals() view returns (uint8)',
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address,address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
  'function mint(address,uint256)',
  'event Transfer(address indexed from,address indexed to,uint256 value)',
  'event Approval(address indexed owner,address indexed spender,uint256 value)',
]);
export const guardAbi = sessionGuardArtifact.abi as Abi;
export const guardBytecode = sessionGuardArtifact.bytecode as Hex;
export const guardDeployedBytecode = sessionGuardArtifact.deployedBytecode as Hex;
export const guardImmutableReferences = sessionGuardArtifact.immutableReferences as Record<string, Array<{ start: number; length: number }>>;
export const tokenFullAbi = testUsdArtifact.abi as Abi;
export const tokenBytecode = testUsdArtifact.bytecode as Hex;
export const tokenDeployedBytecode = testUsdArtifact.deployedBytecode as Hex;
export const tokenImmutableReferences = testUsdArtifact.immutableReferences as Record<string, Array<{ start: number; length: number }>>;
export const client = () => new TachiClient({ baseUrl: SIGNET_RPC });
export async function verifyNetwork(c: Pick<TachiClient, 'getNodeInfo'>) {
  const info = await c.getNodeInfo() as Awaited<ReturnType<TachiClient['getNodeInfo']>> & { evm_chain_id?: number };
  if (info.network !== 'tachi-signet-1' || info.chain_id !== 'tachi-signet-1' || BigInt(info.evm_chain_id ?? 0) !== EVM_CHAIN_ID)
    throw Error('Wrong network: require tachi-signet-1 with EVM chain ID 1413695561');
  return { network: info.network, chainId: info.evm_chain_id, height: info.latest_block_height };
}
export async function tokenRead(c: Pick<TachiClient, 'evmCall'>, contract: string, fn: 'decimals' | 'balanceOf' | 'allowance', owner?: Hex, spender?: Hex) {
  const data = fn === 'decimals'
    ? encodeFunctionData({ abi: tokenAbi, functionName: fn })
    : fn === 'balanceOf'
      ? encodeFunctionData({ abi: tokenAbi, functionName: fn, args: [owner!] })
      : encodeFunctionData({ abi: tokenAbi, functionName: fn, args: [owner!, spender!] });
  const result = await c.evmCall({ to: contract, data });
  if (result.status !== 1 || !result.return_data) throw Error('Token state read failed');
  return BigInt(decodeFunctionResult({ abi: tokenAbi, functionName: fn, data: result.return_data as Hex }));
}
export async function guardRead(
  c: Pick<TachiClient, 'evmCall'>,
  contract: string,
  fn: 'token' | 'lab' | 'leaseDuration' | 'nextSessionId' | 'nextRunId' | 'sessions' | 'runs' | 'hashQuote',
  args: unknown[] = [],
) {
  const data = encodeFunctionData({ abi: guardAbi, functionName: fn, args });
  const result = await c.evmCall({ to: contract, data });
  if (result.status !== 1 || !result.return_data) throw Error(`SessionGuard ${fn}() read failed`);
  return decodeFunctionResult({ abi: guardAbi, functionName: fn, data: result.return_data as Hex });
}
export interface MintProof { contract: Hex; recipient: Hex; hash: string; before: string; amount: string }
export function checkMint(proof: MintProof, receipt: EVMReceipt, state: string, decimals: bigint, after: bigint) {
  if (receipt.status !== 1) throw Error('Mint execution failed');
  if (state !== 'committed') throw Error('Mint pending reconciliation: require committed transaction');
  if (decimals !== 6n || BigInt(proof.amount) !== 60000n || after - BigInt(proof.before) !== 60000n) throw Error('Expected six decimals and exact 60000 atomic-unit increase');
  const matches = receipt.logs.filter(log => {
    if (log.address.toLowerCase() !== proof.contract.toLowerCase()) return false;
    try {
      const decoded = decodeEventLog({ abi: tokenAbi, data: log.data as Hex, topics: log.topics as [Hex, ...Hex[]] });
      return decoded.eventName === 'Transfer' && decoded.args.from === zeroAddress && decoded.args.to.toLowerCase() === proof.recipient.toLowerCase() && decoded.args.value === 60000n;
    } catch { return false; }
  });
  if (matches.length !== 1) throw Error('Missing matching mint event for intended recipient');
  const { contract, recipient, hash, before, amount } = proof;
  return { contract, recipient, hash, before, amount, after: after.toString(), decimals: 6, state, receipt, checkedAt: new Date().toISOString(), explorer: `https://signet.tachibtcscan.com/tx/${proof.hash}` };
}
export async function verifyMint(c: TachiClient, proof: MintProof) {
  await verifyNetwork(c);
  const [receipt, tx, decimals, after, code] = await Promise.all([c.getEvmReceipt(proof.hash), c.getTransaction(proof.hash), tokenRead(c, proof.contract, 'decimals'), tokenRead(c, proof.contract, 'balanceOf', proof.recipient), c.getEvmCode(proof.contract)]);
  if (!code.code || code.code === '0x') throw Error('No token runtime code');
  return checkMint(proof, receipt, tx.state, decimals, after);
}

export function verifyRuntimeBytecode(
  deployedHex: string,
  expectedRuntimeHex: string,
  immutableRefs: Record<string, Array<{ start: number; length: number }>>,
) {
  const cleanDeployed = deployedHex.toLowerCase().replace(/^0x/, '');
  const cleanExpected = expectedRuntimeHex.toLowerCase().replace(/^0x/, '');
  if (!cleanDeployed || cleanDeployed.length % 2 !== 0 || cleanDeployed.length !== cleanExpected.length) {
    throw Error('Runtime bytecode length mismatch');
  }
  const actual = Buffer.from(cleanDeployed, 'hex');
  const expected = Buffer.from(cleanExpected, 'hex');
  const masked = new Uint8Array(expected.length);
  for (const ranges of Object.values(immutableRefs)) {
    for (const range of ranges) {
      if (range.start < 0 || range.length < 0 || range.start + range.length > masked.length) {
        throw Error('Invalid immutable reference range');
      }
      masked.fill(1, range.start, range.start + range.length);
    }
  }
  for (let i = 0; i < expected.length; i++) {
    if (!masked[i] && actual[i] !== expected[i]) {
      throw Error(`Runtime bytecode mismatch at byte offset ${i}`);
    }
  }
  return actual.length;
}

export interface GuardDeployProof {
  contract: Hex;
  hash: string;
  token: Hex;
  lab: Hex;
  leaseDuration: string;
}

export interface GuardDeployReads {
  token: Address;
  lab: Address;
  leaseDuration: bigint;
}

export function checkGuardDeploy(
  proof: GuardDeployProof,
  receipt: EVMReceipt & { contract_address?: string; from?: string },
  state: string,
  runtimeCode: string,
  reads: GuardDeployReads,
) {
  if (state !== 'committed') throw Error('Guard deployment pending reconciliation: require committed transaction');
  if (receipt.status !== 1) throw Error('Guard deployment execution failed');
  if (!receipt.contract_address || receipt.contract_address.toLowerCase() !== proof.contract.toLowerCase()) {
    throw Error('Guard deployment contract address mismatch');
  }
  const runtimeBytes = verifyRuntimeBytecode(runtimeCode, guardDeployedBytecode, guardImmutableReferences);
  if (reads.token.toLowerCase() !== proof.token.toLowerCase()) throw Error('SessionGuard token() mismatch');
  if (reads.lab.toLowerCase() !== proof.lab.toLowerCase()) throw Error('SessionGuard lab() mismatch');
  if (reads.leaseDuration !== BigInt(proof.leaseDuration)) throw Error('SessionGuard leaseDuration() mismatch');
  const { contract, hash, token, lab, leaseDuration } = proof;
  return {
    contract,
    hash,
    token,
    lab,
    leaseDuration: leaseDuration.toString(),
    runtimeBytes,
    state,
    receipt,
    checkedAt: new Date().toISOString(),
    explorer: `https://signet.tachibtcscan.com/tx/${hash}`,
  };
}

async function fetchTxAndReceipt(
  c: Pick<TachiClient, 'getTransaction' | 'getEvmReceipt'>,
  hash: string,
): Promise<{ tx: Awaited<ReturnType<TachiClient['getTransaction']>>; receipt: EVMReceipt & { contract_address?: string; from?: string; to?: string } }> {
  try {
    const [tx, receipt] = await Promise.all([c.getTransaction(hash), c.getEvmReceipt(hash)]);
    if (!tx || !receipt) throw Error('Missing transaction or receipt');
    return { tx, receipt: receipt as EVMReceipt & { contract_address?: string; from?: string; to?: string } };
  } catch (err) {
    throw Error(`Unknown or unavailable transaction ${hash}: ${(err as Error).message}`);
  }
}

export async function verifyGuardDeploy(
  c: Pick<TachiClient, 'getNodeInfo' | 'getTransaction' | 'getEvmReceipt' | 'getEvmCode' | 'evmCall'>,
  proof: GuardDeployProof,
) {
  await verifyNetwork(c);
  const { tx, receipt } = await fetchTxAndReceipt(c, proof.hash);
  const [code, token, lab, leaseDuration] = await Promise.all([
    c.getEvmCode(proof.contract),
    guardRead(c, proof.contract, 'token') as Promise<Address>,
    guardRead(c, proof.contract, 'lab') as Promise<Address>,
    guardRead(c, proof.contract, 'leaseDuration') as Promise<bigint>,
  ]);
  if (!code.code || code.code === '0x') throw Error('No SessionGuard runtime code');
  return checkGuardDeploy(proof, receipt, tx.state, code.code, { token, lab, leaseDuration });
}

export interface DecodedGuardEvent {
  eventName: string;
  args: Record<string, unknown>;
  logIndex?: number;
}

export function decodeGuardEvents(receipt: EVMReceipt, guardAddress: string): DecodedGuardEvent[] {
  const events: DecodedGuardEvent[] = [];
  for (const log of receipt.logs ?? []) {
    if (log.address.toLowerCase() !== guardAddress.toLowerCase()) continue;
    try {
      const decoded = decodeEventLog({ abi: guardAbi, data: log.data as Hex, topics: log.topics as [Hex, ...Hex[]] });
      if (!decoded.eventName) continue;
      events.push({
        eventName: decoded.eventName,
        args: (decoded.args ?? {}) as Record<string, unknown>,
        logIndex: (log as { log_index?: number }).log_index,
      });
    } catch {
      // ignore non-guard logs
    }
  }
  return events;
}

export interface GuardTxExpectation {
  hash: string;
  contract: Hex;
  sender?: Hex;
}

export function checkGuardTx(
  expected: GuardTxExpectation,
  receipt: EVMReceipt & { from?: string; to?: string },
  state: string,
) {
  if (state !== 'committed') throw Error('Transaction pending reconciliation: require committed transaction');
  if (receipt.status !== 1) throw Error('Transaction execution failed');
  if (expected.sender && (!receipt.from || receipt.from.toLowerCase() !== expected.sender.toLowerCase())) {
    throw Error('Transaction sender mismatch');
  }
  if (!receipt.to || receipt.to.toLowerCase() !== expected.contract.toLowerCase()) {
    throw Error('Transaction contract mismatch');
  }
  const events = decodeGuardEvents(receipt, expected.contract).map(ev => ({
    ...ev,
    args: JSON.parse(JSON.stringify(ev.args, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))) as Record<string, unknown>,
  }));
  return {
    hash: expected.hash,
    contract: expected.contract,
    sender: receipt.from,
    state,
    receipt,
    events,
    checkedAt: new Date().toISOString(),
    explorer: `https://signet.tachibtcscan.com/tx/${expected.hash}`,
  };
}

export async function verifyGuardTx(
  c: Pick<TachiClient, 'getNodeInfo' | 'getTransaction' | 'getEvmReceipt'>,
  expected: GuardTxExpectation,
) {
  await verifyNetwork(c);
  const { tx, receipt } = await fetchTxAndReceipt(c, expected.hash);
  return checkGuardTx(expected, receipt, tx.state);
}
