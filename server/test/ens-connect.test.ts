import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolveMcpConnect } from '../src/ens-connect.ts';

function makeEnsReader(record: string | null, chainId = 11155111, seenKeys: string[] = []) {
  return {
    getChainId: async () => chainId,
    getEnsText: async ({ key }: { name: string; key: string }) => {
      seenKeys.push(key);
      return key === 'agent-endpoint[mcp]' ? record : null;
    },
  };
}

test('resolves valid agent-endpoint[mcp] and formats shell-safe codex mcp add command', async () => {
  const seenKeys: string[] = [];
  const result = await resolveMcpConnect('Bench402.eth', {
    ensReader: makeEnsReader('https://judge.kronzter.dev/mcp', 11155111, seenKeys),
  });

  assert.equal(result.name, 'bench402.eth');
  assert.equal(result.url, 'https://judge.kronzter.dev/mcp');
  assert.equal(result.command, "codex mcp add bench402 --url 'https://judge.kronzter.dev/mcp'");
  assert.deepEqual(seenKeys, ['agent-endpoint[mcp]']);
});

test('rejects absent or invalid agent-endpoint[mcp] records and wrong network', async () => {
  const cases: Array<[string, string | null, number, RegExp]> = [
    ['absent record', null, 11155111, /agent-endpoint\[mcp\]/i],
    ['empty record', '   ', 11155111, /agent-endpoint\[mcp\]/i],
    ['non-HTTPS URL', 'http://judge.kronzter.dev/mcp', 11155111, /HTTPS/i],
    ['URL with username/password', 'https://user:pass@judge.kronzter.dev/mcp', 11155111, /credentials/i],
    ['wrong path /health', 'https://judge.kronzter.dev/health', 11155111, /\/mcp/],
    ['trailing slash /mcp/', 'https://judge.kronzter.dev/mcp/', 11155111, /\/mcp/],
    ['URL with query', 'https://judge.kronzter.dev/mcp?session=1', 11155111, /query/i],
    ['URL with bare question mark', 'https://judge.kronzter.dev/mcp?', 11155111, /query/i],
    ['URL with fragment', 'https://judge.kronzter.dev/mcp#top', 11155111, /fragment/i],
    ['URL with bare hash', 'https://judge.kronzter.dev/mcp#', 11155111, /fragment/i],
    ['URL with single quote in path', "https://judge.kronzter.dev/mcp'", 11155111, /invalid|\/mcp/i],
    ['URL with single quote in hostname', "https://a'b.example/mcp", 11155111, /unsafe|hostname/i],
    ['URL with ampersand in hostname', 'https://a&calc.example/mcp', 11155111, /hostname/i],
    ['URL with command substitution in hostname', 'https://$(id);b.example/mcp', 11155111, /hostname/i],
    ['URL with backtick in hostname', 'https://a`id`.example/mcp', 11155111, /hostname/i],
    ['malformed URL', 'not-a-url', 11155111, /invalid/i],
    ['wrong network', 'https://judge.kronzter.dev/mcp', 1, /Sepolia/i],
  ];

  for (const [label, record, chainId, pattern] of cases) {
    await assert.rejects(
      resolveMcpConnect('bench402.eth', { ensReader: makeEnsReader(record, chainId) }),
      pattern,
      label,
    );
  }
});

test('ens:connect CLI exits nonzero with no default URL and never prints RPC URL tokens', () => {
  const result = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'src/ens-connect.ts', 'bench402.eth'],
    {
      cwd: new URL('..', import.meta.url),
      encoding: 'utf8',
      env: {
        ...process.env,
        SEPOLIA_RPC_URL: 'http://127.0.0.1:1/SYNTHETIC_PATH_KEY?token=SYNTHETIC_QUERY_KEY',
      },
    },
  );
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout.trim(), '');
  assert.ok(result.stderr.trim().length > 0);
  assert.doesNotMatch(result.stdout + result.stderr, /SYNTHETIC_PATH_KEY|SYNTHETIC_QUERY_KEY/);
});
