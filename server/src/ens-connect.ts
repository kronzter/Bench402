import { pathToFileURL } from 'node:url';
import { normalize } from 'viem/ens';
import { ensClient } from './ens-client.ts';

export interface EnsConnectReader {
  getChainId(): Promise<number>;
  getEnsText(args: { name: string; key: string }): Promise<string | null>;
}

export interface ResolveMcpConnectDeps {
  ensReader?: EnsConnectReader;
}

export interface ResolvedMcpConnect {
  name: string;
  network: 'sepolia';
  url: string;
  command: string;
}

const DNS_HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
const IPV6_HOSTNAME_RE = /^\[[0-9a-f:]+\]$/;

/** Validate that `agent-endpoint[mcp]` is a credential-free HTTPS `/mcp` URL with no query or fragment. */
export function validateMcpEndpointUrl(rawEndpoint: string): string {
  const trimmed = rawEndpoint.trim();
  if (!trimmed) {
    throw Error('Missing agent-endpoint[mcp] text record');
  }
  if (/['"\s\x00-\x1f\x7f]/.test(trimmed)) {
    throw Error('Invalid agent-endpoint[mcp]: unsafe characters in URL');
  }
  if (trimmed.includes('?')) {
    throw Error('Invalid agent-endpoint[mcp]: query strings are not allowed');
  }
  if (trimmed.includes('#')) {
    throw Error('Invalid agent-endpoint[mcp]: fragments are not allowed');
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw Error('Invalid agent-endpoint[mcp]: malformed URL');
  }
  if (url.protocol !== 'https:') {
    throw Error('Invalid agent-endpoint[mcp]: require HTTPS URL');
  }
  if (url.username || url.password) {
    throw Error('Invalid agent-endpoint[mcp]: URL credentials are not allowed');
  }
  if (!DNS_HOSTNAME_RE.test(url.hostname) && !IPV6_HOSTNAME_RE.test(url.hostname)) {
    throw Error('Invalid agent-endpoint[mcp]: unsafe or invalid hostname');
  }
  if (url.pathname !== '/mcp') {
    throw Error('Invalid agent-endpoint[mcp]: URL path must be /mcp');
  }
  if (url.search) {
    throw Error('Invalid agent-endpoint[mcp]: query strings are not allowed');
  }
  if (url.hash) {
    throw Error('Invalid agent-endpoint[mcp]: fragments are not allowed');
  }
  const normalizedUrl = url.toString();
  if (/['"\s\x00-\x1f\x7f]/.test(normalizedUrl)) {
    throw Error('Invalid agent-endpoint[mcp]: unsafe characters in URL');
  }
  return normalizedUrl;
}

/** Resolve `agent-endpoint[mcp]` on Sepolia and format a shell-safe `codex mcp add` command. */
export async function resolveMcpConnect(
  inputName: string,
  deps: ResolveMcpConnectDeps = {},
): Promise<ResolvedMcpConnect> {
  const trimmed = inputName.trim();
  if (!trimmed) {
    throw Error('Missing ENS name');
  }
  const name = normalize(trimmed);
  if (!name.includes('.')) {
    throw Error(`Invalid ENS name: ${name}`);
  }

  const ensReader = deps.ensReader ?? ensClient();
  if ((await ensReader.getChainId()) !== 11155111) {
    throw Error('ENS MCP discovery requires Sepolia network');
  }

  const rawEndpoint = await ensReader.getEnsText({ name, key: 'agent-endpoint[mcp]' });
  if (!rawEndpoint || !rawEndpoint.trim()) {
    throw Error(`Missing agent-endpoint[mcp] text record for ${name}`);
  }

  const url = validateMcpEndpointUrl(rawEndpoint);
  return {
    name,
    network: 'sepolia',
    url,
    command: `codex mcp add bench402 --url '${url}'`,
  };
}

function sanitizeErrorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message.replace(/https?:\/\/\S+/gi, '<redacted-url>');
}

async function main() {
  if (process.argv.length !== 3) {
    throw Error('Usage: npm --prefix server run ens:connect -- <registered-name>');
  }
  const result = await resolveMcpConnect(process.argv[2]);
  console.log(result.command);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`ENS MCP discovery failed: ${sanitizeErrorMessage(err)}`);
    process.exitCode = 1;
  });
}
