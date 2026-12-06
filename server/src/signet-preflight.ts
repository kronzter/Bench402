import { pathToFileURL } from 'node:url';
import { evmAddressFromPubKey } from '@tachibtc/tachi-sdk-ts';
import { client, verifyNetwork } from './signet.ts';

export const GAS_PREFLIGHT_FLOOR_SATS = 2000n;

export interface GasVtxoClient {
  getAddressVtxos(pubKey: string): Promise<{
    vtxos: Array<{ amount: string | number | bigint; spent?: boolean; locked?: boolean }>;
  }>;
}

export interface GasCheckResult {
  pubKey: string;
  evmAddress: string;
  spendableCount: number;
  spendableSats: bigint;
  ok: boolean;
  detail?: string;
}

/** Checks spendable unspent/unlocked VTXO sats for an x-only Signet public key. */
export async function checkSpendableGas(
  c: GasVtxoClient,
  pubKey: string,
  label = 'signer',
  floorSats = GAS_PREFLIGHT_FLOOR_SATS,
): Promise<GasCheckResult> {
  const { vtxos } = await c.getAddressVtxos(pubKey);
  const spendable = vtxos.filter(v => !v.spent && !v.locked);
  const spendableSats = spendable.reduce((n, v) => n + BigInt(v.amount), 0n);
  const ok = spendable.length > 0 && spendableSats >= floorSats;
  return {
    pubKey,
    evmAddress: evmAddressFromPubKey(pubKey),
    spendableCount: spendable.length,
    spendableSats,
    ok,
    ...(ok ? {} : { detail: `${label} spendable gas ${spendableSats} sats < ${floorSats} sat floor` }),
  };
}

/** Builds a judge-service gas readiness callback backed by Signet VTXO preflight checks. */
export function createSignetGasReadyCheck(
  c: GasVtxoClient,
  buyerPubKey: string,
  labPubKey?: string,
  floorSats = GAS_PREFLIGHT_FLOOR_SATS,
): () => Promise<{ ok: boolean; detail?: string }> {
  return async () => {
    try {
      const buyer = await checkSpendableGas(c, buyerPubKey, 'buyer', floorSats);
      if (!buyer.ok) return { ok: false, detail: buyer.detail };
      if (labPubKey && /^[0-9a-fA-F]{64}$/.test(labPubKey)) {
        const lab = await checkSpendableGas(c, labPubKey, 'lab', floorSats);
        if (!lab.ok) return { ok: false, detail: lab.detail };
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        detail: `Signet gas preflight failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  };
}

async function main() {
  try {
    const keys = process.argv.slice(2);
    if (keys.length !== 2 || keys.some(k => !/^[0-9a-fA-F]{64}$/.test(k)) || keys[0].toLowerCase() === keys[1].toLowerCase()) {
      throw Error('Supply two distinct buyer/lab x-only public keys');
    }
    const c = client();
    console.log(JSON.stringify(await verifyNetwork(c)));
    for (const pubKey of keys) {
      const res = await checkSpendableGas(c, pubKey);
      console.log(JSON.stringify({
        pubKey: res.pubKey,
        evmAddress: res.evmAddress,
        spendableCount: res.spendableCount,
        spendableSats: res.spendableSats.toString(),
      }));
      if (!res.ok) throw Error('Fund both identities with spendable VTXOs; 2000 sats is preflight floor, each write still estimates gas');
    }
  } catch {
    console.error('Preflight failed: require Signet access and two funded distinct x-only public identities. No signer is needed.');
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}
