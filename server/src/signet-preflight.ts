import { evmAddressFromPubKey } from '@tachibtc/tachi-sdk-ts';
import { client, verifyNetwork } from './signet.ts';
try {
  const keys = process.argv.slice(2);
  if (keys.length !== 2 || keys.some(k => !/^[0-9a-fA-F]{64}$/.test(k)) || keys[0].toLowerCase() === keys[1].toLowerCase()) throw Error('Supply two distinct buyer/lab x-only public keys');
  const c = client(); console.log(JSON.stringify(await verifyNetwork(c)));
  for (const pubKey of keys) {
    const { vtxos } = await c.getAddressVtxos(pubKey);
    const spendable = vtxos.filter(v => !v.spent && !v.locked);
    const sats = spendable.reduce((n, v) => n + BigInt(v.amount), 0n);
    console.log(JSON.stringify({ pubKey, evmAddress: evmAddressFromPubKey(pubKey), spendableCount: spendable.length, spendableSats: sats.toString() }));
    if (!spendable.length || sats < 2000n) throw Error('Fund both identities with spendable VTXOs; 2000 sats is preflight floor, each write still estimates gas');
  }
} catch { console.error('Preflight failed: require Signet access and two funded distinct x-only public identities. No signer is needed.'); process.exitCode = 1; }
