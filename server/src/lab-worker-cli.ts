// Private lab worker CLI: holds lab signer access, pulls immutable job records over authenticated TLS, and sends settle/refund transactions.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Address } from 'viem';
import { getHardwareProfileSync, FIXTURE_PROFILE, REPO_ROOT } from './bench-record.ts';
import { client as signetClient } from './signet.ts';
import { loadSignerFromFile } from './signet-tx.ts';
import { createLabWorker, createRemoteLabSource, createSignetWorkerChain } from './lab-worker.ts';

function usage(): never {
  console.error(
    'Usage:\n' +
      '  lab-worker once [--job <id>]\n' +
      '  lab-worker watch [--interval-ms <ms>]\n' +
      '  lab-worker refund-unhonorable --job <id> --code <code> --detail <text>',
  );
  process.exit(2);
}

function parseFlags(argv: string[]) {
  const flags = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (!flag.startsWith('--') || i + 1 >= argv.length) usage();
    flags.set(flag, argv[i + 1]);
    i += 1;
  }
  return flags;
}

async function buildWorker() {
  const signerFile = process.env.TACHI_SIGNER_FILE;
  const expectedSender = process.env.TACHI_EXPECTED_SENDER;
  const guardAddress = (process.env.BENCH402_GUARD_CONTRACT || process.env.SESSIONGUARD_CONTRACT) as Address | undefined;
  const tokenAddress = (process.env.BENCH402_TOKEN_CONTRACT || process.env.TESTUSD_CONTRACT) as Address | undefined;
  const baseUrl = process.env.BENCH402_LAB_URL || 'https://bench402.kronzter.dev';
  const authToken = process.env.BENCH402_WORKER_AUTH_TOKEN;

  if (!signerFile || !expectedSender || !guardAddress || !tokenAddress || !authToken) {
    throw Error('Set TACHI_SIGNER_FILE, TACHI_EXPECTED_SENDER, SESSIONGUARD_CONTRACT, TESTUSD_CONTRACT, and BENCH402_WORKER_AUTH_TOKEN');
  }

  const signer = await loadSignerFromFile(signerFile, expectedSender);
  const operationsDir = process.env.TACHI_OPERATIONS_DIR ?? resolve(REPO_ROOT, 'server/.operations');
  const workerDir = process.env.BENCH402_WORKER_DIR ?? resolve(REPO_ROOT, 'server/.lab-worker');
  const profile = process.env.BENCH402_RUNNER_MODE === 'fixture' ? FIXTURE_PROFILE : getHardwareProfileSync();
  const source = createRemoteLabSource({
    baseUrl,
    authToken,
    allowInsecureLocalhost: process.env.BENCH402_ALLOW_LOCALHOST_WORKER === '1',
  });
  const chain = createSignetWorkerChain({
    client: signetClient(),
    signer,
    operationsDir,
    guardAddress,
    tokenAddress,
  });
  return { worker: createLabWorker({ workerDir, profile, chain, source }), source };
}

export async function runLabWorkerCli(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  if (!cmd) usage();
  const flags = parseFlags(rest);
  const { worker, source } = await buildWorker();

  if (cmd === 'once') {
    const job = flags.get('--job');
    if (job) {
      console.log(JSON.stringify(await worker.processJob(job), null, 2));
      return 0;
    }
    const jobs = await source.listBoundJobs();
    const results = [];
    for (const item of jobs) {
      if (!item.settled) {
        results.push(await worker.processJob(item.jobId));
      }
    }
    console.log(JSON.stringify({ processed: results }, null, 2));
    return 0;
  }

  if (cmd === 'watch') {
    const intervalMs = Number(flags.get('--interval-ms') ?? 3000);
    console.log(`lab-worker watching bound jobs every ${intervalMs}ms`);
    for (;;) {
      try {
        const jobs = await source.listBoundJobs();
        for (const item of jobs) {
          if (!item.settled) {
            const res = await worker.processJob(item.jobId);
            if (res.action !== 'pending-execution' && res.action !== 'already-settled') {
              console.log(JSON.stringify(res));
            }
          }
        }
      } catch (err) {
        console.error('Worker poll error:', err instanceof Error ? err.message : String(err));
      }
      await new Promise(r => setTimeout(r, intervalMs));
    }
  }

  if (cmd === 'refund-unhonorable') {
    const job = flags.get('--job');
    const code = flags.get('--code') ?? 'RESERVATION_UNHONORABLE';
    const detail = flags.get('--detail') ?? 'Lab unable to honor reserved slot';
    if (!job) usage();
    console.log(JSON.stringify(await worker.refundUnhonorableReservation(job, code, detail), null, 2));
    return 0;
  }

  usage();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runLabWorkerCli(process.argv.slice(2))
    .then(code => {
      process.exitCode = code;
    })
    .catch((err: unknown) => {
      console.error('Lab worker error:', err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    });
}
