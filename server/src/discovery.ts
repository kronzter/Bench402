import { isAddress, toCoinType, zeroAddress, type Address } from 'viem';
import { normalize } from 'viem/ens';
import { health } from './status.ts';
export const TACHI_CHAIN_ID = 0x54434849;
export const receivingCoinType = toCoinType(TACHI_CHAIN_ID);
export interface EnsReader {
  getChainId(): Promise<number>;
  hasReceivingAddress(name: string): Promise<boolean>;
  getEnsText(args: { name: string; key: string }): Promise<string | null>;
  getEnsAddress(args: { name: string; coinType: bigint; strict: boolean }): Promise<string | null>;
}
export interface AgentContextProfile {
  service: string;
  benchId: string;
  recipe: string;
  chainId: number;
  token?: Address;
  guard?: Address;
}
export interface DiscoveryPolicy {
  requireContracts?: boolean;
  expectedToken?: string;
  expectedGuard?: string;
  expectedPayee?: string;
  expectedOrigin?: string;
}
function isNonZeroAddress(value: unknown): value is Address {
  return typeof value === 'string' && isAddress(value) && value !== zeroAddress;
}
export function validateProfile(value: unknown): asserts value is AgentContextProfile {
  const p = value as Record<string, unknown> | null;
  if (!p || p.service !== health.service || p.benchId !== health.benchId || p.recipe !== health.recipe || p.chainId !== TACHI_CHAIN_ID)
    throw Error('Invalid agent-context: require bench402, bench402-01, ble.adv and verified Tachi chain ID');
  if (p.token !== undefined && !isNonZeroAddress(p.token)) throw Error('Invalid agent-context token address');
  if (p.guard !== undefined && !isNonZeroAddress(p.guard)) throw Error('Invalid agent-context guard address');
}
export async function readEnsProfileRecords(input: string, client: EnsReader, policy?: DiscoveryPolicy) {
  const name = normalize(input);
  if (await client.getChainId() !== 11155111) throw Error('ENS reader requires Sepolia network');
  const [endpoint, context, receivingAddress, hasAddress] = await Promise.all([
    client.getEnsText({ name, key: 'agent-endpoint[http]' }),
    client.getEnsText({ name, key: 'agent-context' }),
    client.getEnsAddress({ name, coinType: receivingCoinType, strict: true }),
    client.hasReceivingAddress(name),
  ]);
  if (!endpoint) throw Error('Missing agent-endpoint[http]; publish the full HTTPS health URL');
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.username || url.password) throw Error('Endpoint must use HTTPS without credentials');
  if (url.pathname !== '/health') throw Error('Endpoint must preserve /health URL');
  if (policy?.expectedOrigin && url.origin !== policy.expectedOrigin) throw Error('Endpoint origin differs from buyer policy');
  if (!hasAddress || !receivingAddress || !isAddress(receivingAddress) || receivingAddress === zeroAddress) throw Error('Missing valid Tachi receiving address; publish ENSIP-11 chain-specific address');
  if (policy?.expectedPayee && receivingAddress.toLowerCase() !== policy.expectedPayee.toLowerCase()) throw Error('Resolved payee differs from buyer policy');
  let profile: unknown;
  try { profile = JSON.parse(context ?? ''); } catch { throw Error('Missing or invalid JSON agent-context'); }
  validateProfile(profile);
  if ((policy?.requireContracts || policy?.expectedToken || policy?.expectedGuard) && (!profile.token || !profile.guard)) {
    throw Error('Missing token and guard addresses in agent-context');
  }
  if (policy?.expectedToken && profile.token?.toLowerCase() !== policy.expectedToken.toLowerCase()) {
    throw Error('Resolved token address differs from buyer policy');
  }
  if (policy?.expectedGuard && profile.guard?.toLowerCase() !== policy.expectedGuard.toLowerCase()) {
    throw Error('Resolved guard address differs from buyer policy');
  }
  const runsUrl = new URL('/runs', url.origin).toString();
  return {
    name,
    network: 'sepolia' as const,
    chainId: TACHI_CHAIN_ID,
    receivingCoinType: receivingCoinType.toString(),
    endpoint,
    runsUrl,
    origin: url.origin,
    receivingAddress,
    profile,
  };
}
export async function resolveLab(input: string, client: EnsReader, fetcher: typeof fetch = fetch, policy?: DiscoveryPolicy) {
  const records = await readEnsProfileRecords(input, client, policy);
  let response: Response;
  try { response = await fetcher(records.endpoint, { signal: AbortSignal.timeout(10000), redirect: 'error' }); }
  catch { throw Error('Lab endpoint unreachable; check published URL and external HTTPS hosting'); }
  if (!response.ok) throw Error(`Lab endpoint returned HTTP ${response.status}`);
  let observed: Record<string, unknown>;
  try { observed = await response.json() as Record<string, unknown>; } catch { throw Error('Expected bench402 health JSON'); }
  if (
    !observed ||
    observed.service !== health.service ||
    observed.benchId !== health.benchId ||
    observed.recipe !== health.recipe ||
    typeof observed.hardwareDispatchAvailable !== 'boolean'
  ) {
    throw Error('Endpoint does not return matching bench402 health; refuse unrelated HTTP 200');
  }
  return { ...records, health: observed };
}

export function assertPublished(
  result: Awaited<ReturnType<typeof readEnsProfileRecords>>,
  endpoint: string,
  address: string,
  contracts?: { token?: string; guard?: string },
) {
  if (result.endpoint !== endpoint || result.receivingAddress.toLowerCase() !== address.toLowerCase()) {
    throw Error('Published endpoint or receiving address differs from intended lab identity');
  }
  if (contracts?.token && result.profile.token?.toLowerCase() !== contracts.token.toLowerCase()) {
    throw Error('Published token address differs from intended deployment');
  }
  if (contracts?.guard && result.profile.guard?.toLowerCase() !== contracts.guard.toLowerCase()) {
    throw Error('Published guard address differs from intended deployment');
  }
}
