import { createPublicClient, http } from 'viem';
import { sepolia } from 'viem/chains';
import { resolveLab } from './discovery.ts';
try {
  if (process.argv.length !== 3) throw Error('Usage: npm run ens:resolve -- <registered-name>');
  const client = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL) });
  console.log(JSON.stringify(await resolveLab(process.argv[2], client), null, 2));
} catch (error) { console.error(error instanceof Error ? error.message : 'ENS resolution failed'); process.exitCode = 1; }
