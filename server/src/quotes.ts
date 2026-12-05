import { encodeAbiParameters, keccak256, parseAbiParameters, toHex, type Address, type Hex } from 'viem';
export interface Quote {
  quoteId: Hex; sessionId: bigint; buyer: Address; jobId: Hex; firmwareHash: Hex;
  recipeId: number; paramsHash: Hex; amount: bigint; expiresAt: bigint; payee: Address;
}
const typeString = 'bench402.quote.v1(uint256 chainId,address guard,bytes32 quoteId,uint256 sessionId,address buyer,bytes32 jobId,bytes32 firmwareHash,uint8 recipeId,bytes32 paramsHash,uint128 amount,uint64 expiresAt,address payee)';
export const quoteTypeHash = keccak256(toHex(typeString));
const encoding = parseAbiParameters('bytes32, uint256, address, (bytes32 quoteId,uint256 sessionId,address buyer,bytes32 jobId,bytes32 firmwareHash,uint8 recipeId,bytes32 paramsHash,uint128 amount,uint64 expiresAt,address payee)');
export function encodeQuote(chainId: bigint, guard: Address, quote: Quote) { return encodeAbiParameters(encoding, [quoteTypeHash, chainId, guard, quote]); }
export function hashQuote(chainId: bigint, guard: Address, quote: Quote) { return keccak256(encodeQuote(chainId, guard, quote)); }
