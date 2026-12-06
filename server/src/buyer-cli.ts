// Buyer CLI: shares purchase, precheck, simulation, status, timeout, and close functions with buyer.ts.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readEnsProfileRecords, resolveLab } from './discovery.ts';
import { ensClient } from './ens-client.ts';
import { PINNED_EXAMPLE_BASE, assertImageSelection, REPO_ROOT, type BuiltBuildRef, type RunImageSelection } from './bench-record.ts';
import { client as signetClient } from './signet.ts';
import { loadSignerFromFile } from './signet-tx.ts';
import {
  buyerClaimTimeout,
  buyerCloseSession,
  buyerStatus,
  buyHardwareRun,
  createSignetBuyerChain,
  openBoundedBuyerSession,
  precheckFirmware,
  simulateThirdAttemptCap,
  verifyResolvedGuardAndToken,
} from './buyer.ts';

function usage(): never {
  console.error(
    'Usage:\n' +
      '  buyer-cli resolve <ens-name>\n' +
      '  buyer-cli precheck-firmware --name <ens-name> [--base <commit>] (--diff <patch-file> | --empty)\n' +
      '  buyer-cli open-session --name <ens-name> [--ttl <seconds>] [--allow-offline]\n' +
      '  buyer-cli buy --name <ens-name> --image <buggy|fixed|built> [--build-id <id> --base <commit> --diff-sha256 <hex> --digest <sha256>] [--job <id>] [--session <id>] [--no-wait]\n' +
      '  buyer-cli simulate-cap --name <ens-name> --session <id> --image <buggy|fixed|built> [--build-id <id> --base <commit> --diff-sha256 <hex> --digest <sha256>] [--job <id>]\n' +
      '  buyer-cli status --name <ens-name> [--job <id>] [--session <id>] [--run <id>]\n' +
      '  buyer-cli claim-timeout --name <ens-name> --run <id>\n' +
      '  buyer-cli close-session --name <ens-name> --session <id>',
  );
  process.exit(2);
}

function parseFlags(argv: string[]) {
  const flags = new Map<string, string>();
  const bools = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (!flag.startsWith('--')) usage();
    if (flag === '--no-wait' || flag === '--allow-offline' || flag === '--empty') {
      bools.add(flag);
      continue;
    }
    if (i + 1 >= argv.length) usage();
    flags.set(flag, argv[i + 1]);
    i += 1;
  }
  return { flags, bools };
}

function parseRunImageArgs(flags: Map<string, string>): {
  image: RunImageSelection;
  build?: BuiltBuildRef;
  admittedSha256?: string;
} {
  const imageRaw = flags.get('--image');
  if (!imageRaw) usage();
  if (imageRaw === 'built') {
    const buildId = flags.get('--build-id');
    const base = flags.get('--base') ?? PINNED_EXAMPLE_BASE;
    const diffSha256 = flags.get('--diff-sha256');
    const digest = flags.get('--digest');
    if (!buildId || !diffSha256 || !digest) {
      throw Error('--image built requires --build-id, --diff-sha256, and --digest (plus optional --base)');
    }
    return {
      image: 'built',
      build: { buildId, base, diffSha256 },
      admittedSha256: digest,
    };
  }
  assertImageSelection(imageRaw);
  return { image: imageRaw };
}

async function makeSignetBuyerChain() {
  const signerFile = process.env.BUYER_SIGNER_FILE;
  if (!signerFile) throw Error('Set BUYER_SIGNER_FILE locally');
  const expected = process.env.BUYER_EVM_ADDRESS;
  const signer = await loadSignerFromFile(signerFile, expected || undefined);
  const operationsDir = process.env.BUYER_OPERATIONS_DIR ?? resolve(REPO_ROOT, 'server/.buyer-operations');
  return createSignetBuyerChain({
    client: signetClient(),
    signer,
    operationsDir,
  });
}

export async function runBuyerCli(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  if (!cmd) usage();
  const ec = ensClient();

  if (cmd === 'resolve') {
    if (rest.length !== 1) usage();
    const res = await resolveLab(rest[0], ec, fetch, { requireContracts: true });
    console.log(JSON.stringify(res, null, 2));
    return 0;
  }

  const { flags, bools } = parseFlags(rest);
  const name = flags.get('--name') ?? process.env.LAB_NAME ?? 'bench402.eth';

  if (cmd === 'precheck-firmware') {
    const buildAuthToken = process.env.BENCH402_BUILD_AUTH_TOKEN;
    if (!buildAuthToken) throw Error('Set BENCH402_BUILD_AUTH_TOKEN locally');
    const diffPath = flags.get('--diff');
    const empty = bools.has('--empty');
    if (empty === Boolean(diffPath)) usage();
    const diff = empty ? '' : await readFile(diffPath!, 'utf8');
    const base = flags.get('--base');
    const res = await precheckFirmware({
      name,
      ensReader: ec,
      diff,
      base,
      buildAuthToken,
    });
    console.log(JSON.stringify(res, null, 2));
    return 0;
  }

  const chain = await makeSignetBuyerChain();

  if (cmd === 'open-session') {
    const resolved = bools.has('--allow-offline')
      ? await readEnsProfileRecords(name, ec, { requireContracts: true })
      : await resolveLab(name, ec, fetch, { requireContracts: true });
    const { token, guard } = await verifyResolvedGuardAndToken(chain, resolved);
    const ttlRaw = flags.get('--ttl');
    const sessionTtlSeconds = ttlRaw ? Number(ttlRaw) : undefined;
    if (sessionTtlSeconds !== undefined && (!Number.isInteger(sessionTtlSeconds) || sessionTtlSeconds <= 0)) {
      throw Error('--ttl must be a positive integer');
    }
    const opened = await openBoundedBuyerSession({ chain, token, guard, sessionTtlSeconds });
    console.log(JSON.stringify({
      sessionId: opened.sessionId.toString(),
      budget: opened.budget.toString(),
      expiresAt: opened.expiresAt.toString(),
      hash: opened.hash,
      explorer: `https://signet.tachibtcscan.com/tx/${opened.hash}`,
    }, null, 2));
    return 0;
  }

  if (cmd === 'buy') {
    const { image, build, admittedSha256 } = parseRunImageArgs(flags);
    const jobId = flags.get('--job');
    const sessionRaw = flags.get('--session');
    const sessionId = sessionRaw ? BigInt(sessionRaw) : undefined;
    const purchaseDir = process.env.BUYER_PURCHASE_DIR ?? resolve(REPO_ROOT, 'server/.buyer-purchases');
    const res = await buyHardwareRun({
      name,
      ensReader: ec,
      chain,
      purchaseDir,
      image,
      build,
      admittedSha256,
      jobId,
      sessionId,
      wait: !bools.has('--no-wait'),
    });
    console.log(JSON.stringify(res, null, 2));
    return 0;
  }

  if (cmd === 'simulate-cap') {
    const sessionRaw = flags.get('--session');
    if (!sessionRaw) usage();
    const { image, build, admittedSha256 } = parseRunImageArgs(flags);
    const jobId = flags.get('--job');
    const res = await simulateThirdAttemptCap({
      name,
      ensReader: ec,
      chain,
      sessionId: BigInt(sessionRaw),
      image,
      build,
      admittedSha256,
      jobId,
    });
    console.log(JSON.stringify(res, null, 2));
    return 0;
  }

  if (cmd === 'status') {
    const jobId = flags.get('--job');
    const sessionRaw = flags.get('--session');
    const runRaw = flags.get('--run');
    const res = await buyerStatus({
      name,
      ensReader: ec,
      chain,
      jobId,
      sessionId: sessionRaw ? BigInt(sessionRaw) : undefined,
      runId: runRaw ? BigInt(runRaw) : undefined,
    });
    console.log(JSON.stringify(res, null, 2));
    return 0;
  }

  if (cmd === 'claim-timeout') {
    const runRaw = flags.get('--run');
    if (!runRaw) usage();
    const res = await buyerClaimTimeout({ name, ensReader: ec, chain, runId: BigInt(runRaw) });
    console.log(JSON.stringify(res, null, 2));
    return 0;
  }

  if (cmd === 'close-session') {
    const sessionRaw = flags.get('--session');
    if (!sessionRaw) usage();
    const res = await buyerCloseSession({ name, ensReader: ec, chain, sessionId: BigInt(sessionRaw) });
    console.log(JSON.stringify(res, null, 2));
    return 0;
  }

  usage();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runBuyerCli(process.argv.slice(2))
    .then(code => {
      process.exitCode = code;
    })
    .catch((err: unknown) => {
      console.error('Buyer CLI error:', err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    });
}
