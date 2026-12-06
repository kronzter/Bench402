import { pathToFileURL } from 'node:url';
import type { Address } from 'viem';
import { createBenchJobService, DEFAULT_JOB_STORE_DIR } from './bench-jobs.ts';
import { createHardwareRunnerConfig, createMockRunnerConfig } from './bench-runner.ts';
import { BASE_HEALTH, createLabHttpServer, createLabRunsService, createSignetLabChainVerifier } from './lab-service.ts';
import { client as signetClient, SIGNET_RPC } from './signet.ts';
import { TACHI_CHAIN_ID } from './discovery.ts';
import { TachiClient } from '@tachibtc/tachi-sdk-ts';

export const health = BASE_HEALTH;

export function createStatusServer() {
  return createLabHttpServer({ hardwareDispatchAvailable: false });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 4020);
  const host = process.env.HOST ?? '127.0.0.1';
  const guard = process.env.BENCH402_GUARD_CONTRACT || process.env.SESSIONGUARD_CONTRACT;
  const token = process.env.BENCH402_TOKEN_CONTRACT || process.env.TESTUSD_CONTRACT;
  const payee = process.env.BENCH402_LAB_ADDRESS || process.env.LAB_EVM_ADDRESS;
  const origin = process.env.BENCH402_PUBLIC_ORIGIN || 'https://bench402.kronzter.dev';

  if (guard && token && payee) {
    const mode = process.env.BENCH402_RUNNER_MODE === 'hardware' ? 'hardware' : 'fixture';
    const storeDir = process.env.BENCH402_JOB_DIR || DEFAULT_JOB_STORE_DIR;
    const runnerConfig =
      mode === 'hardware'
        ? createHardwareRunnerConfig({
            pythonExecutable: process.env.BENCH402_RUNNER_EXE || 'python',
            benchPyPath: process.env.BENCH402_BENCH_PY || undefined,
            benchStateDir: process.env.BENCH402_BENCH_STATE || undefined,
          })
        : createMockRunnerConfig();
    const benchJobs = createBenchJobService({ storeDir, runnerConfig });
    const rpcClient = process.env.BENCH402_SIGNET_RPC ? new TachiClient({ baseUrl: process.env.BENCH402_SIGNET_RPC }) : signetClient();
    const runsService = createLabRunsService({
      storeDir,
      benchJobs,
      chain: createSignetLabChainVerifier(rpcClient, guard as Address),
      config: {
        chainId: BigInt(TACHI_CHAIN_ID),
        token: token as Address,
        guard: guard as Address,
        payee: payee as Address,
        publicOrigin: origin,
        source: mode,
        pinnedBase: process.env.BENCH402_PINNED_BASE || undefined,
      },
    });
    createLabHttpServer({
      runsService,
      hardwareDispatchAvailable: true,
      workerAuthToken: process.env.BENCH402_WORKER_AUTH_TOKEN || undefined,
      buildAuthToken: process.env.BENCH402_BUILD_AUTH_TOKEN || undefined,
      checkRunnerHealth: async () => {
        const res = await benchJobs.health();
        const checkedAt = new Date().toISOString();
        if (res.kind === 'ok') {
          return { status: res.status, checkedAt };
        }
        throw Error(res.reason);
      },
    }).listen(port, host, () => {
      console.log(`bench402 lab server (${mode} mode, ${SIGNET_RPC}) listening on ${host}:${port}`);
    });
  } else {
    createStatusServer().listen(port, host, () => console.log(`bench402 status listening on port ${port}`));
  }
}
