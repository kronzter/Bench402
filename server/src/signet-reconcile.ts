import { client } from './signet.ts';
import { reconcileSignetOperation } from './signet-tx.ts';

try {
  const proof = await reconcileSignetOperation(client(), process.argv[2] ?? '');
  console.log(JSON.stringify(proof, null, 2));
} catch {
  console.error('Reconciliation incomplete: original hash may be pending, failed, unavailable, or state changed. Keep operation open; never write again automatically.');
  process.exitCode = 1;
}
