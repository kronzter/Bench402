import { createInterface } from 'node:readline';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Readable, Writable } from 'node:stream';
import type { Address } from 'viem';
import {
  PINNED_EXAMPLE_BASE,
  REPO_ROOT,
  generateJobId,
  validateJobId,
  type BuiltBuildRef,
} from './bench-record.ts';
import {
  buyHardwareRun,
  createSignetBuyerChain,
  precheckFirmware,
  verifyResolvedGuardAndToken,
  type BuyerChainAdapter,
} from './buyer.ts';
import { resolveLab, type DiscoveryPolicy, type EnsReader } from './discovery.ts';
import { ensClient } from './ens-client.ts';
import { BLE_ADV_EXPECTED_NAME, BLE_ADV_RECIPE, BLE_ADV_WINDOW_MS } from './runs-protocol.ts';
import { client as signetClient } from './signet.ts';
import { loadSignerFromFile } from './signet-tx.ts';

export interface BuyerMcpMandate {
  name: string;
  sessionId: bigint;
  base: string;
  purchaseDir: string;
  buildAuthToken: string;
  policy: DiscoveryPolicy & { requireContracts: true };
  pinnedDigest?: string;
  pollIntervalMs?: number;
  maxPollAttempts?: number;
}

interface CachedMcpBuild extends BuiltBuildRef {
  imageSha256: string;
}

const TOOLS = [
  {
    name: 'resolve_lab',
    description:
      'Resolve the pinned ENSv2 lab profile live, verify guard/token/payee/origin policy, and inspect the pinned pre-funded session.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: { type: 'string', description: 'Optional ENS name; must match the pinned lab name.' },
      },
    },
  },
  {
    name: 'precheck_firmware',
    description:
      'Submit a bounded LF root-relative diff of firmware/example/main/ble_adv.c against the pinned base to the lab for controlled build admission (never flashes hardware).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['diff'],
      properties: {
        diff: {
          type: 'string',
          description: 'LF unified diff against the pinned base (empty string builds the unmodified pinned example).',
        },
        base: {
          type: 'string',
          pattern: '^[0-9a-f]{40}$',
          description: 'Optional 40-char commit hash; must match the pinned example commit.',
        },
      },
    },
  },
  {
    name: 'run_on_hardware',
    description:
      'Execute one paid ble.adv / LabSensor / 5000 ms hardware run on the pinned session for an ADMITTED buildId, returning structured evidence or a resumableJobId.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['buildId'],
      properties: {
        buildId: { type: 'string', description: 'ADMITTED buildId from precheck_firmware.' },
        imageSha256: { type: 'string', pattern: '^[0-9a-f]{64}$' },
        diffSha256: { type: 'string', pattern: '^[0-9a-f]{64}$' },
        jobId: { type: 'string', description: 'Optional lowercase jobId to start or resume a prior reservation.' },
        wait: { type: 'boolean', description: 'Wait for hardware completion (default true).' },
      },
    },
  },
];

function sanitizeText(msg: string, secrets: string[]): string {
  let out = msg;
  for (const s of secrets) {
    if (s && s.length >= 4) out = out.split(s).join('[redacted]');
  }
  return out;
}

async function readJsonOrNull<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

export function createBuyerMcpServer(options: {
  input?: Readable;
  output?: Writable;
  ensReader: EnsReader;
  chain?: BuyerChainAdapter;
  getChain?: () => Promise<BuyerChainAdapter>;
  fetcher?: typeof fetch;
  mandate: BuyerMcpMandate;
  redactedSecrets?: string[];
}) {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const fetcher = options.fetcher ?? fetch;
  const { mandate } = options;
  const secrets = [
    mandate.buildAuthToken,
    ...(options.redactedSecrets ?? []),
  ];
  const buildsCacheDir = join(resolve(mandate.purchaseDir), 'mcp-builds');
  const memoryBuilds = new Map<string, CachedMcpBuild>();

  let chainPromise: Promise<BuyerChainAdapter> | null = options.chain ? Promise.resolve(options.chain) : null;
  function resolveChain(): Promise<BuyerChainAdapter> {
    if (!chainPromise) {
      if (!options.getChain) throw Error('No buyer chain adapter configured');
      chainPromise = options.getChain();
    }
    return chainPromise;
  }

  async function saveCachedBuild(rec: CachedMcpBuild) {
    memoryBuilds.set(rec.buildId, rec);
    await mkdir(buildsCacheDir, { recursive: true, mode: 0o700 });
    await writeFile(join(buildsCacheDir, `${rec.buildId}.json`), JSON.stringify(rec, null, 2) + '\n', { mode: 0o600 });
  }

  async function loadCachedBuild(buildIdRaw: string): Promise<CachedMcpBuild | null> {
    const buildId = validateJobId(buildIdRaw);
    const inMem = memoryBuilds.get(buildId);
    if (inMem) return inMem;
    const onDisk = await readJsonOrNull<CachedMcpBuild>(join(buildsCacheDir, `${buildId}.json`));
    if (onDisk) memoryBuilds.set(buildId, onDisk);
    return onDisk;
  }

  async function handleToolCall(name: string, rawArgs: Record<string, unknown>) {
    if (name === 'resolve_lab') {
      const requestedName = typeof rawArgs.name === 'string' && rawArgs.name ? rawArgs.name : mandate.name;
      if (requestedName !== mandate.name) {
        throw Error(`Refusing unpinned ENS name ${requestedName}; mandate pins ${mandate.name}`);
      }
      const chain = await resolveChain();
      const resolved = await resolveLab(mandate.name, options.ensReader, fetcher, mandate.policy);
      const contracts = await verifyResolvedGuardAndToken(chain, resolved);
      const session = await chain.getSession(contracts.guard, mandate.sessionId);
      if (session.buyer.toLowerCase() !== chain.buyerAddress.toLowerCase()) {
        throw Error(`Pinned session ${mandate.sessionId.toString()} does not belong to buyer`);
      }
      const result = {
        name: resolved.name,
        origin: resolved.origin,
        runsUrl: resolved.runsUrl,
        payee: resolved.receivingAddress,
        token: contracts.token,
        guard: contracts.guard,
        leaseDuration: contracts.leaseDuration.toString(),
        health: resolved.health,
        recipe: BLE_ADV_RECIPE,
        expectedName: BLE_ADV_EXPECTED_NAME,
        windowMs: BLE_ADV_WINDOW_MS,
        pinnedBase: mandate.base,
        session: {
          sessionId: mandate.sessionId.toString(),
          available: session.available.toString(),
          expiresAt: session.expiresAt.toString(),
          runCount: session.runCount,
          liveReservations: session.liveReservations,
          closed: session.closed,
        },
      };
      return {
        isError: false,
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        structuredContent: result,
      };
    }

    if (name === 'precheck_firmware') {
      if (typeof rawArgs.diff !== 'string') {
        throw Error('precheck_firmware requires a string diff');
      }
      if (rawArgs.base !== undefined && String(rawArgs.base).toLowerCase() !== mandate.base.toLowerCase()) {
        throw Error(`base must equal pinned commit ${mandate.base}`);
      }
      const res = await precheckFirmware({
        name: mandate.name,
        ensReader: options.ensReader,
        diff: rawArgs.diff,
        base: mandate.base,
        buildAuthToken: mandate.buildAuthToken,
        policy: mandate.policy,
        fetcher,
      });
      if (res.status === 'ADMITTED' && res.buildId && res.imageSha256) {
        if (mandate.pinnedDigest && res.imageSha256.toLowerCase() !== mandate.pinnedDigest.toLowerCase()) {
          throw Error(`Admitted imageSha256 ${res.imageSha256} disagrees with pinned digest ${mandate.pinnedDigest}`);
        }
        await saveCachedBuild({
          buildId: res.buildId,
          base: res.base,
          diffSha256: res.diffSha256,
          imageSha256: res.imageSha256,
        });
      }
      const structured = {
        status: res.status,
        ...(res.buildId ? { buildId: res.buildId } : {}),
        base: res.base,
        diffSha256: res.diffSha256,
        ...(res.imageSha256 ? { imageSha256: res.imageSha256 } : {}),
        ...(res.reason ? { reason: res.reason } : {}),
      };
      return {
        isError: res.status === 'UNAVAILABLE',
        content: [{ type: 'text', text: JSON.stringify(structured, null, 2) }],
        structuredContent: structured,
      };
    }

    if (name === 'run_on_hardware') {
      if (typeof rawArgs.buildId !== 'string' || !rawArgs.buildId) {
        throw Error('run_on_hardware requires buildId from precheck_firmware');
      }
      const cached = await loadCachedBuild(rawArgs.buildId);
      const diffSha256 = typeof rawArgs.diffSha256 === 'string' ? rawArgs.diffSha256.toLowerCase() : cached?.diffSha256;
      const imageSha256 = typeof rawArgs.imageSha256 === 'string' ? rawArgs.imageSha256.toLowerCase() : cached?.imageSha256;
      if (!diffSha256 || !imageSha256) {
        throw Error(`Unknown buildId ${rawArgs.buildId}; run precheck_firmware first or supply diffSha256 and imageSha256`);
      }
      if (cached && (cached.diffSha256 !== diffSha256 || cached.imageSha256 !== imageSha256)) {
        throw Error(`Supplied diffSha256/imageSha256 disagrees with prechecked build ${rawArgs.buildId}`);
      }
      if (mandate.pinnedDigest && imageSha256 !== mandate.pinnedDigest.toLowerCase()) {
        throw Error(`Build imageSha256 ${imageSha256} disagrees with pinned digest ${mandate.pinnedDigest}`);
      }
      const jobId =
        typeof rawArgs.jobId === 'string' && rawArgs.jobId
          ? validateJobId(rawArgs.jobId)
          : generateJobId().replace('p2-m2-', 'p2-m4-');
      if (jobId !== jobId.toLowerCase()) {
        throw Error('jobId must be lowercase');
      }
      const chain = await resolveChain();
      try {
        const res = await buyHardwareRun({
          name: mandate.name,
          ensReader: options.ensReader,
          chain,
          purchaseDir: mandate.purchaseDir,
          image: 'built',
          build: { buildId: validateJobId(rawArgs.buildId), base: mandate.base, diffSha256 },
          admittedSha256: imageSha256,
          jobId,
          sessionId: mandate.sessionId,
          policy: mandate.policy,
          fetcher,
          wait: rawArgs.wait !== false,
          pollIntervalMs: mandate.pollIntervalMs,
          maxPollAttempts: mandate.maxPollAttempts,
        });
        return {
          isError: false,
          content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
          structuredContent: res,
        };
      } catch (err) {
        const msg = sanitizeText(err instanceof Error ? err.message : String(err), secrets);
        const key = jobId.toLowerCase();
        const [purchase, reserved] = await Promise.all([
          readJsonOrNull<Record<string, unknown>>(join(resolve(mandate.purchaseDir), `${key}.purchase.json`)),
          readJsonOrNull<Record<string, unknown>>(join(resolve(mandate.purchaseDir), `${key}.reserved.json`)),
        ]);
        if (purchase || reserved) {
          const pending = {
            status: 'pending_or_interrupted',
            resumableJobId: jobId,
            sessionId: mandate.sessionId.toString(),
            buildId: rawArgs.buildId,
            hasPurchaseIntent: Boolean(purchase),
            hasReservation: Boolean(reserved),
            error: msg,
          };
          return {
            isError: true,
            content: [{ type: 'text', text: JSON.stringify(pending, null, 2) }],
            structuredContent: pending,
          };
        }
        throw Error(msg);
      }
    }

    throw Error(`Unknown tool ${name}`);
  }

  function writeMsg(msg: unknown) {
    output.write(JSON.stringify(msg) + '\n');
  }

  return {
    async start(): Promise<void> {
      const rl = createInterface({ input, crlfDelay: Infinity });
      for await (const rawLine of rl) {
        const line = rawLine.trim();
        if (!line) continue;
        let req: { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
        try {
          req = JSON.parse(line);
        } catch {
          writeMsg({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
          continue;
        }
        const id = req.id;
        if (req.method === 'notifications/initialized' || id === undefined) {
          continue;
        }
        try {
          if (req.method === 'initialize') {
            writeMsg({
              jsonrpc: '2.0',
              id,
              result: {
                protocolVersion: typeof req.params?.protocolVersion === 'string' ? req.params.protocolVersion : '2024-11-05',
                capabilities: { tools: {} },
                serverInfo: { name: 'bench402-buyer-mcp', version: '1.0.0' },
              },
            });
          } else if (req.method === 'ping') {
            writeMsg({ jsonrpc: '2.0', id, result: {} });
          } else if (req.method === 'tools/list') {
            writeMsg({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
          } else if (req.method === 'tools/call') {
            const toolName = typeof req.params?.name === 'string' ? req.params.name : '';
            const args = (req.params?.arguments && typeof req.params.arguments === 'object' ? req.params.arguments : {}) as Record<string, unknown>;
            try {
              const out = await handleToolCall(toolName, args);
              writeMsg({ jsonrpc: '2.0', id, result: out });
            } catch (err) {
              const msg = sanitizeText(err instanceof Error ? err.message : String(err), secrets);
              writeMsg({
                jsonrpc: '2.0',
                id,
                result: { isError: true, content: [{ type: 'text', text: msg }] },
              });
            }
          } else {
            writeMsg({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${req.method}` } });
          }
        } catch (err) {
          const msg = sanitizeText(err instanceof Error ? err.message : String(err), secrets);
          writeMsg({ jsonrpc: '2.0', id, error: { code: -32603, message: msg } });
        }
      }
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sessionRaw = process.env.BUYER_SESSION_ID;
  const buildAuthToken = process.env.BENCH402_BUILD_AUTH_TOKEN;
  const expectedOrigin = process.env.BENCH402_EXPECTED_ORIGIN || 'https://bench402.kronzter.dev';
  const expectedGuard = (process.env.BENCH402_EXPECTED_GUARD || process.env.SESSIONGUARD_CONTRACT) as Address | undefined;
  const expectedToken = (process.env.BENCH402_EXPECTED_TOKEN || process.env.TESTUSD_CONTRACT) as Address | undefined;
  const expectedPayee = (process.env.BENCH402_EXPECTED_PAYEE || process.env.LAB_EVM_ADDRESS) as Address | undefined;

  if (!sessionRaw || !/^[1-9]\d*$/.test(sessionRaw)) {
    throw Error('BUYER_SESSION_ID must be set to the pinned pre-funded session ID');
  }
  if (!buildAuthToken) {
    throw Error('BENCH402_BUILD_AUTH_TOKEN must be set for precheck_firmware');
  }
  if (!expectedGuard || !expectedToken || !expectedPayee) {
    throw Error('Pin BENCH402_EXPECTED_GUARD, BENCH402_EXPECTED_TOKEN, and BENCH402_EXPECTED_PAYEE');
  }

  const server = createBuyerMcpServer({
    ensReader: ensClient(),
    getChain: async () => {
      const signerFile = process.env.BUYER_SIGNER_FILE;
      if (!signerFile) throw Error('Set BUYER_SIGNER_FILE locally');
      const signer = await loadSignerFromFile(signerFile, process.env.BUYER_EVM_ADDRESS || undefined);
      const operationsDir = process.env.BUYER_OPERATIONS_DIR ?? resolve(REPO_ROOT, 'server/.buyer-operations');
      return createSignetBuyerChain({ client: signetClient(), signer, operationsDir });
    },
    mandate: {
      name: process.env.LAB_NAME || 'bench402.eth',
      sessionId: BigInt(sessionRaw),
      base: process.env.BENCH402_PINNED_BASE || PINNED_EXAMPLE_BASE,
      purchaseDir: process.env.BUYER_PURCHASE_DIR ?? resolve(REPO_ROOT, 'server/.buyer-purchases'),
      buildAuthToken,
      pinnedDigest: process.env.BUYER_PINNED_DIGEST || undefined,
      policy: {
        requireContracts: true,
        expectedOrigin,
        expectedGuard,
        expectedToken,
        expectedPayee,
      },
    },
    redactedSecrets: [
      process.env.BUYER_SIGNER_FILE ?? '',
      process.env.SEPOLIA_RPC_URL ?? '',
      process.env.BENCH402_WORKER_AUTH_TOKEN ?? '',
    ],
  });
  server.start().catch(err => {
    console.error('Buyer MCP error:', err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
