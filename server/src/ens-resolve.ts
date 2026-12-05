import { ensClient } from './ens-client.ts';
import { resolveLab } from './discovery.ts';
try {
  if (process.argv.length !== 3) throw Error('Usage: npm run ens:resolve -- <registered-name>');
  const client = ensClient();
  console.log(JSON.stringify(await resolveLab(process.argv[2], client), null, 2));
} catch (error) { console.error('ENS resolution failed: verify Sepolia access, explicit Tachi receiving address, agent-context, agent-endpoint[http] and reachable matching HTTPS health.'); process.exitCode = 1; }
