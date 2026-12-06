import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Address } from 'viem';
import { PINNED_EXAMPLE_BASE, REPO_ROOT } from './bench-record.ts';
import {
  createBrowserAgentRunner,
  createDefaultBrowserAgentOps,
  createGeminiModelClient,
} from './browser-agent.ts';
import { createSignetBuyerChain } from './buyer.ts';
import { ensClient } from './ens-client.ts';
import { createJudgeHttpServer, createJudgeService, DEFAULT_JUDGE_STORE_DIR } from './judge-service.ts';
import { createPublicMcpHandler, loadReadOnlyHistoricalEvidence } from './public-mcp.ts';
import { client as signetClient } from './signet.ts';
import { loadSignerFromFile } from './signet-tx.ts';

async function main() {
  const port = Number(process.env.JUDGE_PORT ?? process.env.PORT ?? 4030);
  const host = process.env.JUDGE_HOST ?? '127.0.0.1';
  const labName = process.env.LAB_NAME || 'bench402.eth';
  const storeDir = process.env.JUDGE_STORE_DIR || DEFAULT_JUDGE_STORE_DIR;
  const operationsDir = process.env.BUYER_OPERATIONS_DIR || resolve(REPO_ROOT, 'server/.buyer-operations');
  const buildAuthToken = process.env.BENCH402_BUILD_AUTH_TOKEN || '';
  const geminiApiKey = process.env.GEMINI_API_KEY || '';
  const pinnedBase = process.env.BENCH402_PINNED_BASE || PINNED_EXAMPLE_BASE;
  const challengeRepoUrl = process.env.BENCH402_CHALLENGE_REPO_URL || undefined;
  const challengeSourceDir = process.env.BENCH402_CHALLENGE_CHECKOUT_DIR || undefined;
  const maxSponsoredSessions = Number(process.env.JUDGE_MAX_SPONSORED_SESSIONS ?? 3);

  const signerFile = process.env.BUYER_SIGNER_FILE;
  if (!signerFile) {
    throw Error('Set BUYER_SIGNER_FILE to run the persistent P2 judge service');
  }
  const signer = await loadSignerFromFile(signerFile, process.env.BUYER_EVM_ADDRESS || undefined);
  const rpcClient = signetClient();
  const chain = createSignetBuyerChain({ client: rpcClient, signer, operationsDir });
  const ensReader = ensClient();

  const policy = {
    requireContracts: true,
    ...(process.env.BENCH402_EXPECTED_ORIGIN ? { expectedOrigin: process.env.BENCH402_EXPECTED_ORIGIN } : {}),
    ...(process.env.BENCH402_EXPECTED_GUARD || process.env.SESSIONGUARD_CONTRACT
      ? { expectedGuard: (process.env.BENCH402_EXPECTED_GUARD || process.env.SESSIONGUARD_CONTRACT) as Address }
      : {}),
    ...(process.env.BENCH402_EXPECTED_TOKEN || process.env.TESTUSD_CONTRACT
      ? { expectedToken: (process.env.BENCH402_EXPECTED_TOKEN || process.env.TESTUSD_CONTRACT) as Address }
      : {}),
    ...(process.env.BENCH402_EXPECTED_PAYEE || process.env.LAB_EVM_ADDRESS
      ? { expectedPayee: (process.env.BENCH402_EXPECTED_PAYEE || process.env.LAB_EVM_ADDRESS) as Address }
      : {}),
  };

  const runWorkflow =
    geminiApiKey && buildAuthToken
      ? createBrowserAgentRunner({
          ensReader,
          buildAuthToken,
          pinnedBase,
          challengeSourceDir,
          challengeRepoUrl,
          model: createGeminiModelClient({
            apiKey: geminiApiKey,
            model: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
          }),
          ops: createDefaultBrowserAgentOps({
            labName,
            ensReader,
            chain,
            buildAuthToken,
            pinnedBase,
            policy,
          }),
          redactedSecrets: [
            geminiApiKey,
            signerFile,
            process.env.SEPOLIA_RPC_URL ?? '',
            process.env.BENCH402_WORKER_AUTH_TOKEN ?? '',
          ],
        })
      : undefined;

  const judgeService = createJudgeService({
    storeDir,
    operationsDir,
    signerPubKey: signer.pubKey,
    labName,
    ensReader,
    chain,
    policy,
    maxSponsoredSessions,
    runWorkflow,
  });

  const handleMcp = createPublicMcpHandler({
    judgeService,
    labName,
    ensReader,
    chain,
    buildAuthToken: buildAuthToken || undefined,
    pinnedBase,
    policy,
    redactedSecrets: [
      geminiApiKey,
      signerFile,
      process.env.SEPOLIA_RPC_URL ?? '',
      process.env.BENCH402_WORKER_AUTH_TOKEN ?? '',
    ],
  });

  const baseServer = createJudgeHttpServer({
    judgeService,
    allowedOrigin: process.env.JUDGE_ALLOWED_ORIGIN || '*',
    handleMcp: async (req, res) => {
      await handleMcp(req, res);
    },
  });

  // Expose read-only historical evidence independently of the bench host
  const origListeners = baseServer.listeners('request') as Array<(req: unknown, res: unknown) => void>;
  baseServer.removeAllListeners('request');
  baseServer.on('request', async (req, res) => {
    const urlPath = (req.url ?? '/').split('?')[0];
    if (req.method === 'GET' && urlPath === '/api/evidence') {
      res.setHeader('access-control-allow-origin', process.env.JUDGE_ALLOWED_ORIGIN || '*');
      res.setHeader('content-type', 'application/json');
      res.setHeader('cache-control', 'no-store');
      res.writeHead(200);
      res.end(JSON.stringify(await loadReadOnlyHistoricalEvidence()));
      return;
    }
    for (const listener of origListeners) {
      listener.call(baseServer, req, res);
    }
  });

  baseServer.listen(port, host, () => {
    console.log(`bench402 judge service listening on http://${host}:${port} (MCP at /mcp)`);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('Judge service failed:', err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
