// Buyer CLI: shares purchase, status, timeout, and close functions with buyer.ts.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readEnsProfileRecords, resolveLab } from './discovery.ts';
import { ensClient } from './ens-client.ts';
import { assertImageSelection, REPO_ROOT, type ImageSelection } from './bench-record.ts';
import { client as signetClient } from './signet.ts';
import { loadSignerFromFile } from './signet-tx.ts';
import {
  buyerClaimTimeout,
  buyerCloseSession,
  buyerStatus,
  buyHardwareRun,
  createSignetBuyerChain,
  openBoundedBuyerSession,
  verifyResolvedGuardAndToken,
} from './buyer.ts';

function usage(): never {
  console.error(
    'Usage:\n' +
      '  buyer-cli resolve <ens-name>\n' +
      '  buyer-cli open-session --name <ens-name> [--ttl <seconds>] [--allow-offline]\n' +
      '  buyer-cli buy --name <ens-name> --image <buggy|fixed> [--job <id>] [--session <id>] [--no-wait]\n' +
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
    if (flag === '--no-wait' || flag === '--allow-offline') {
      bools.add(flag);
      continue;
    }
    if (i + 1 >= argv.length) usage();
    flags.set(flag, argv[i + 1]);
    i += 1;
  }
  return { flags, bools };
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
    const imageRaw = flags.get('--image');
    if (!imageRaw) usage();
    assertImageSelection(imageRaw);
    const image: ImageSelection = imageRaw;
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
      jobId,
      sessionId,
      wait: !bools.has('--no-wait'),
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
