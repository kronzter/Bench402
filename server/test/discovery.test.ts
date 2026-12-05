import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStatusServer, health } from '../src/status.ts';
import { resolveLab, assertPublished } from '../src/discovery.ts';
const address = '0x1111111111111111111111111111111111111111';
const profile = { service: 'bench402', benchId: 'bench402-01', recipe: 'ble.adv', chainId: 1413695561 };
function reader(endpoint: string | null = 'https://lab.example/health', payee: string | null = address) {
  return { getChainId: async () => 11155111, hasReceivingAddress: async () => true, getEnsText: async ({ key }: { key: string }) => key === 'agent-context' ? JSON.stringify(profile) : endpoint, getEnsAddress: async () => payee };
}
const fetchOk = async () => Response.json(health);
test('GET /health serves read-only bench status', async () => {
  const server = createStatusServer();
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  try {
    const port = (server.address() as { port: number }).port;
    const response = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(response.status, 200); assert.deepEqual(await response.json(), health);
    assert.equal((await fetch(`http://127.0.0.1:${port}/other`)).status, 404);
  } finally { await new Promise<void>((r, e) => server.close(err => err ? e(err) : r())); }
});
test('name-only resolution validates records and service', async () => {
  const result = await resolveLab('lab.eth', reader(), fetchOk);
  assert.equal(result.name, 'lab.eth'); assert.equal(result.receivingAddress, address);
  assert.equal(result.endpoint, 'https://lab.example/health'); assert.deepEqual(result.health, health);
});
for (const [description, client, fetcher, error] of [
  ['missing endpoint', reader(null), fetchOk, /agent-endpoint/],
  ['missing receiving address', reader(undefined, null), fetchOk, /receiving address/],
  ['unreachable endpoint', reader(), async () => { throw Error('offline'); }, /unreachable/],
  ['unrelated HTTP 200', reader(), async () => Response.json({ hello: 'world' }), /bench402 health/],
  ['wrong network', { ...reader(), getChainId: async () => 1 }, fetchOk, /Sepolia/],
  ['non-HTTPS endpoint', reader('http://lab.example/health'), fetchOk, /HTTPS/],
] as const) test(description, async () => { await assert.rejects(resolveLab('lab.eth', client, fetcher), error); });

test('default EVM fallback is refused without explicit chain record', async () => {
  await assert.rejects(resolveLab('lab.eth', { ...reader(), hasReceivingAddress: async () => false }, fetchOk), /receiving address/);
});
test('publisher rejects a readback different from the intended lab', async () => {
  const result = await resolveLab('lab.eth', reader(), fetchOk);
  assert.throws(() => assertPublished(result, result.endpoint, '0x2222222222222222222222222222222222222222'), /differs/);
});
test('CLI never prints RPC URL tokens on network failure', async () => {
  const { spawnSync } = await import('node:child_process');
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/ens-resolve.ts', 'lab.eth'], { encoding: 'utf8', env: { ...process.env, SEPOLIA_RPC_URL: 'http://127.0.0.1:1/SYNTHETIC_PATH_KEY?token=SYNTHETIC_QUERY_KEY' } });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /ENS resolution failed/);
  assert.doesNotMatch(result.stdout + result.stderr, /SYNTHETIC_PATH_KEY|SYNTHETIC_QUERY_KEY/);
});
