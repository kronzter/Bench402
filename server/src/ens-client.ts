import { createPublicClient, decodeFunctionResult, encodeFunctionData, http, parseAbi, toHex } from 'viem';
import { namehash, normalize, packetToBytes } from 'viem/ens';
import { sepolia } from 'viem/chains';
import { receivingCoinType } from './discovery.ts';
const universalAbi = parseAbi(['function resolveWithGateways(bytes name,bytes data,string[] gateways) view returns (bytes,address)']);
const hasAbi = parseAbi(['function hasAddr(bytes32 node,uint256 coinType) view returns (bool)']);
export function ensClient() {
  const publicClient = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL || undefined) });
  return {
    getChainId: publicClient.getChainId,
    getEnsAddress: publicClient.getEnsAddress,
    getEnsText: publicClient.getEnsText,
    async hasReceivingAddress(input: string) {
      const name = normalize(input);
      const [data] = await publicClient.readContract({
        address: sepolia.contracts.ensUniversalResolver.address, abi: universalAbi,
        functionName: 'resolveWithGateways', args: [toHex(packetToBytes(name)), encodeFunctionData({ abi: hasAbi, functionName: 'hasAddr', args: [namehash(name), receivingCoinType] }), ['x-batch-gateway:true']],
      });
      return decodeFunctionResult({ abi: hasAbi, functionName: 'hasAddr', data });
    },
  };
}
