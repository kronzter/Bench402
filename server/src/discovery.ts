import { isAddress, toCoinType, zeroAddress } from 'viem';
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
export function validateProfile(value: unknown): asserts value is { service: string; benchId: string; recipe: string; chainId: number } {
  const p = value as Record<string, unknown> | null;
  if (!p || p.service !== health.service || p.benchId !== health.benchId || p.recipe !== health.recipe || p.chainId !== TACHI_CHAIN_ID)
    throw Error('Invalid agent-context: require bench402, bench402-01, ble.adv and verified Tachi chain ID');
}
export async function resolveLab(input: string, client: EnsReader, fetcher: typeof fetch = fetch) {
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
  if (!hasAddress || !receivingAddress || !isAddress(receivingAddress) || receivingAddress === zeroAddress) throw Error('Missing valid Tachi receiving address; publish ENSIP-11 chain-specific address');
  let profile: unknown;
  try { profile = JSON.parse(context ?? ''); } catch { throw Error('Missing or invalid JSON agent-context'); }
  validateProfile(profile);
  let response: Response;
  try { response = await fetcher(endpoint, { signal: AbortSignal.timeout(10000), redirect: 'error' }); }
  catch { throw Error('Lab endpoint unreachable; check published URL and external HTTPS hosting'); }
  if (!response.ok) throw Error(`Lab endpoint returned HTTP ${response.status}`);
  let observed: Record<string, unknown>;
  try { observed = await response.json() as Record<string, unknown>; } catch { throw Error('Expected bench402 health JSON'); }
  if (!observed || Object.entries(health).some(([key, value]) => observed[key] !== value)) throw Error('Endpoint does not return matching bench402 health; refuse unrelated HTTP 200');
  return { name, network: 'sepolia', chainId: TACHI_CHAIN_ID, receivingCoinType: receivingCoinType.toString(), endpoint, receivingAddress, profile, health: observed };
}

export function assertPublished(result: Awaited<ReturnType<typeof resolveLab>>, endpoint: string, address: string) {
  if (result.endpoint !== endpoint || result.receivingAddress.toLowerCase() !== address.toLowerCase()) throw Error('Published endpoint or receiving address differs from intended lab identity');
}
