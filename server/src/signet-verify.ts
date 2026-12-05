import { readFile } from 'node:fs/promises';
import { client, verifyMint, type MintProof } from './signet.ts';
try {
  if (process.argv.length !== 3) throw Error('Usage: signet:verify -- <public-mint-proof.json>');
  const proof = JSON.parse(await readFile(process.argv[2], 'utf8')) as MintProof;
  console.log(JSON.stringify(await verifyMint(client(), proof), null, 2));
} catch { console.error('Signet verification incomplete: require committed successful receipt, correct token/recipient, six decimals and exact 60000 increase. Pending writes remain open; reconcile the original hash.'); process.exitCode = 1; }
