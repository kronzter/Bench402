import { TachiClient, EVM_CHAIN_ID } from '@tachibtc/tachi-sdk-ts';
import type { EVMReceipt } from '@tachibtc/tachi-sdk-ts';
import { decodeEventLog, decodeFunctionResult, encodeFunctionData, parseAbi, zeroAddress, type Hex } from 'viem';
export const SIGNET_RPC = 'https://rpc-signet.tachibtc.com';
export const tokenAbi = parseAbi(['function decimals() view returns (uint8)', 'function balanceOf(address) view returns (uint256)', 'function mint(address,uint256)', 'event Transfer(address indexed from,address indexed to,uint256 value)']);
export const client = () => new TachiClient({ baseUrl: SIGNET_RPC });
export async function verifyNetwork(c: TachiClient) {
  const info = await c.getNodeInfo() as Awaited<ReturnType<TachiClient['getNodeInfo']>> & { evm_chain_id?: number };
  if (info.network !== 'tachi-signet-1' || info.chain_id !== 'tachi-signet-1' || BigInt(info.evm_chain_id ?? 0) !== EVM_CHAIN_ID)
    throw Error('Wrong network: require tachi-signet-1 with EVM chain ID 1413695561');
  return { network: info.network, chainId: info.evm_chain_id, height: info.latest_block_height };
}
export async function tokenRead(c: Pick<TachiClient, 'evmCall'>, contract: string, fn: 'decimals' | 'balanceOf', recipient?: Hex) {
  const data = fn === 'decimals' ? encodeFunctionData({ abi: tokenAbi, functionName: fn }) : encodeFunctionData({ abi: tokenAbi, functionName: fn, args: [recipient!] });
  const result = await c.evmCall({ to: contract, data });
  if (result.status !== 1 || !result.return_data) throw Error('Token state read failed');
  return BigInt(decodeFunctionResult({ abi: tokenAbi, functionName: fn, data: result.return_data as Hex }));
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
      return decoded.args.from === zeroAddress && decoded.args.to.toLowerCase() === proof.recipient.toLowerCase() && decoded.args.value === 60000n;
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
