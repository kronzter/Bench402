import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Address } from 'viem';
import {
  REPO_ROOT,
  type RunImageSelection,
  type BuiltBuildRef,
} from './bench-record.ts';
import {
  buyerClaimTimeout,
  buyerCloseSession,
  openBoundedBuyerSession,
  simulateThirdAttemptCap,
  verifyResolvedGuardAndToken,
  type BuyerChainAdapter,
} from './buyer.ts';
import { readEnsProfileRecords, type DiscoveryPolicy, type EnsReader } from './discovery.ts';
import { listSignerOperations, syncDir } from './operations.ts';
import { BLE_ADV_AMOUNT, SESSION_BUDGET } from './runs-protocol.ts';
import type { PublicAvailabilityStatus } from './lab-service.ts';

export const DEFAULT_JUDGE_STORE_DIR = resolve(REPO_ROOT, 'server/.judge-service');

export interface JudgeTimelineEvent {
  id: string;
  at: string;
  kind: 'tool' | 'state' | 'diff' | 'measurement' | 'payment' | 'error';
  title: string;
  detail: string;
  payload?: Record<string, unknown>;
}

export interface JudgeMeasurementSummary {
  jobId: string;
  runId?: string;
  outcome: 'PASS' | 'FAIL' | 'INFRA_ERROR' | 'BUSY';
  findingCode: string;
  findingDetail: string;
  flashedSha256?: string;
  admittedSha256?: string;
  primaryHex?: string;
  uartExcerpt?: string;
  paymentState?: 'reserved' | 'settled' | 'refunded' | 'pending' | 'timeout_claimable';
  reserveTx?: string;
  terminalTx?: string;
}

export interface JudgeCapSimulation {
  revertData: string;
  revertName: string;
  quoteHash?: string;
  calldata?: string;
  blockHeight?: string;
  benchExecutionCount?: number;
}

export interface JudgeAvailabilitySnapshot {
  status: PublicAvailabilityStatus;
  lastCheckedAt: string;
  hardwareDispatchAvailable: boolean | null;
  liveSessionsAvailable: boolean;
  sponsorRemainingSessions: number;
  reason?: string;
}

export interface PersistedVisitorSession {
  version: 1;
  visitorSessionId: string;
  createdAt: string;
  openOperationId: string;
  signetSessionId?: string;
  signetSessionExpiresAt?: string;
  openTxHash?: string;
  purchaseDir: string;
  workspaceDir: string;
  allowanceAtomic: string;
  remainingAtomic: string;
  spentAtomic: string;
  runCount: number;
  maxRuns: number;
  closed: boolean;
  workflowStatus: 'idle' | 'running' | 'completed' | 'failed';
  workflowId?: string;
  explorationResetAt?: string;
  proposedDiff?: string;
  timeline: JudgeTimelineEvent[];
  measurements: JudgeMeasurementSummary[];
  capSimulation?: JudgeCapSimulation;
  errorMessage?: string;
}

export interface PublicVisitorSessionView {
  kind: 'live';
  visitorSessionId: string;
  signetSessionId?: string;
  availability: JudgeAvailabilitySnapshot;
  workflowStatus: 'idle' | 'running' | 'completed' | 'failed' | 'live_unavailable';
  remainingAtomic: string;
  spentAtomic: string;
  runCount: number;
  maxRuns: number;
  closed: boolean;
  explorationResetAt?: string;
  proposedDiff?: string;
  timeline: JudgeTimelineEvent[];
  measurements: JudgeMeasurementSummary[];
  capSimulation?: JudgeCapSimulation;
  errorMessage?: string;
}

interface JudgeLedgerState {
  version: 1;
  sessionsCreated: number;
  allocatedAtomic: string;
}

export interface JudgeWorkflowContext {
  session: PersistedVisitorSession;
  persistUpdate: (patch: Partial<PersistedVisitorSession>) => Promise<PersistedVisitorSession>;
  appendTimeline: (event: Omit<JudgeTimelineEvent, 'id' | 'at'>) => Promise<void>;
}

async function atomicWriteJson(targetPath: string, value: unknown): Promise<void> {
  await mkdir(dirname(targetPath), { recursive: true, mode: 0o700 });
  const tmpPath = `${targetPath}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(tmpPath, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  await rename(tmpPath, targetPath);
  await syncDir(dirname(targetPath));
}

async function readJsonOrNull<T>(filePath: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(filePath, 'utf8')) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

async function hasUnresolvedOperations(operationsDir: string, signerPubKey?: string): Promise<boolean> {
  if (signerPubKey) {
    const ops = await listSignerOperations(operationsDir, signerPubKey);
    return ops.some((op) => op.status !== 'completed');
  }
  let entries: string[];
  try {
    entries = await readdir(operationsDir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw err;
  }
  for (const file of entries) {
    if (!file.endsWith('.intent.json') && !file.endsWith('.signed.json')) continue;
    const base = file.replace(/\.(intent|signed)\.json$/, '');
    const complete = await readJsonOrNull<{ state?: string; receipt?: { status?: number } }>(
      join(operationsDir, `${base}.complete.json`),
    );
    if (!complete || complete.state !== 'committed' || complete.receipt?.status !== 1) {
      return true;
    }
  }
  return false;
}

export function createJudgeService(options: {
  storeDir?: string;
  operationsDir: string;
  signerPubKey?: string;
  labName: string;
  ensReader: EnsReader;
  chain: BuyerChainAdapter;
  fetcher?: typeof fetch;
  policy?: DiscoveryPolicy;
  maxSponsoredSessions?: number;
  sessionTtlSeconds?: number;
  checkGasReady?: () => Promise<{ ok: boolean; detail?: string }>;
  runWorkflow?: (ctx: JudgeWorkflowContext) => Promise<void>;
}) {
  const storeDir = options.storeDir ?? DEFAULT_JUDGE_STORE_DIR;
  const visitorsDir = join(storeDir, 'visitors');
  const ledgerPath = join(storeDir, 'judge-state.json');
  const fetcher = options.fetcher ?? fetch;
  const maxSponsoredSessions = options.maxSponsoredSessions ?? 3;
  const sessionTtlSeconds = options.sessionTtlSeconds ?? 3600;

  let exclusiveQueue: Promise<unknown> = Promise.resolve();
  const inFlightWorkflows = new Map<string, Promise<void>>();
  let reconciledOnBoot = false;

  async function enqueueExclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = exclusiveQueue.then(fn, fn);
    exclusiveQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function ensureBootReconciled(): Promise<void> {
    if (reconciledOnBoot) return;
    reconciledOnBoot = true;
    await mkdir(visitorsDir, { recursive: true, mode: 0o700 });
    const files = await readdir(visitorsDir);
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      const rec = await readJsonOrNull<PersistedVisitorSession>(join(visitorsDir, file));
      if (rec && rec.workflowStatus === 'running') {
        rec.workflowStatus = 'failed';
        rec.errorMessage = 'Service restarted while workflow was active; review persisted state or resume.';
        rec.timeline.push({
          id: randomUUID(),
          at: new Date().toISOString(),
          kind: 'state',
          title: 'Workflow interrupted by service restart',
          detail: 'Preserved persisted session IDs and receipts; ready to inspect or resume.',
        });
        await atomicWriteJson(join(visitorsDir, file), rec);
      }
    }
  }

  async function readLedger(): Promise<JudgeLedgerState> {
    const existing = await readJsonOrNull<JudgeLedgerState>(ledgerPath);
    return existing ?? { version: 1, sessionsCreated: 0, allocatedAtomic: '0' };
  }

  async function readVisitorOrThrow(visitorSessionId: string): Promise<PersistedVisitorSession> {
    await ensureBootReconciled();
    if (!/^[0-9a-f]{32}$/.test(visitorSessionId)) {
      throw Error('Invalid visitorSessionId');
    }
    const rec = await readJsonOrNull<PersistedVisitorSession>(join(visitorsDir, `${visitorSessionId}.json`));
    if (!rec) {
      throw Error(`Unknown visitor session ${visitorSessionId}`);
    }
    return rec;
  }

  async function saveVisitor(rec: PersistedVisitorSession): Promise<PersistedVisitorSession> {
    await atomicWriteJson(join(visitorsDir, `${rec.visitorSessionId}.json`), rec);
    return rec;
  }

  async function getAvailability(): Promise<JudgeAvailabilitySnapshot> {
    await ensureBootReconciled();
    const now = new Date().toISOString();
    const ledger = await readLedger();
    const sponsorRemainingSessions = Math.max(0, maxSponsoredSessions - ledger.sessionsCreated);

    let resolved;
    try {
      resolved = await readEnsProfileRecords(options.labName, options.ensReader, {
        requireContracts: true,
        ...options.policy,
      });
    } catch (err) {
      return {
        status: 'Unknown',
        lastCheckedAt: now,
        hardwareDispatchAvailable: null,
        liveSessionsAvailable: false,
        sponsorRemainingSessions,
        reason: `ENS discovery failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    let status: PublicAvailabilityStatus = 'Unknown';
    let hardwareDispatchAvailable: boolean | null = null;
    let lastCheckedAt = now;
    let healthReason: string | undefined;

    try {
      const res = await fetcher(resolved.endpoint, { signal: AbortSignal.timeout(8000), redirect: 'error' });
      if (!res.ok) {
        status = 'Offline';
        healthReason = `Lab /health returned HTTP ${res.status}`;
      } else {
        const body = (await res.json()) as Record<string, unknown>;
        if (
          body?.service !== 'bench402' ||
          body?.benchId !== 'bench402-01' ||
          body?.recipe !== 'ble.adv' ||
          typeof body?.hardwareDispatchAvailable !== 'boolean'
        ) {
          status = 'Unknown';
          healthReason = 'Lab /health payload failed identity validation';
        } else {
          hardwareDispatchAvailable = body.hardwareDispatchAvailable;
          if (typeof body.lastCheckedAt === 'string') lastCheckedAt = body.lastCheckedAt;
          if (
            body.availability === 'Available' ||
            body.availability === 'Busy' ||
            body.availability === 'Offline' ||
            body.availability === 'Unknown'
          ) {
            status = body.availability;
          } else {
            status = body.hardwareDispatchAvailable ? 'Available' : 'Offline';
          }
          if (!body.hardwareDispatchAvailable) {
            healthReason = 'Hardware dispatch is disabled on the bench host';
          }
        }
      }
    } catch (err) {
      status = 'Offline';
      healthReason = `Lab /health unreachable: ${err instanceof Error ? err.message : String(err)}`;
    }

    if (status === 'Offline' || status === 'Unknown') {
      return {
        status,
        lastCheckedAt,
        hardwareDispatchAvailable,
        liveSessionsAvailable: false,
        sponsorRemainingSessions,
        reason: healthReason,
      };
    }

    if (sponsorRemainingSessions <= 0) {
      return {
        status,
        lastCheckedAt,
        hardwareDispatchAvailable,
        liveSessionsAvailable: false,
        sponsorRemainingSessions: 0,
        reason: 'Live sessions unavailable: sponsored visitor session allowance exhausted',
      };
    }

    try {
      if (await hasUnresolvedOperations(options.operationsDir, options.signerPubKey)) {
        return {
          status,
          lastCheckedAt,
          hardwareDispatchAvailable,
          liveSessionsAvailable: false,
          sponsorRemainingSessions,
          reason: 'Live sessions unavailable: buyer signer has unresolved operation requiring reconciliation',
        };
      }

      if (options.checkGasReady) {
        const gas = await options.checkGasReady();
        if (!gas.ok) {
          return {
            status,
            lastCheckedAt,
            hardwareDispatchAvailable,
            liveSessionsAvailable: false,
            sponsorRemainingSessions,
            reason: `Live sessions unavailable: ${gas.detail ?? 'insufficient test sats for gas'}`,
          };
        }
      }

      const { token } = await verifyResolvedGuardAndToken(options.chain, resolved);
      const balance = await options.chain.getTokenBalance(token, options.chain.buyerAddress);
      if (balance < SESSION_BUDGET) {
        return {
          status,
          lastCheckedAt,
          hardwareDispatchAvailable,
          liveSessionsAvailable: false,
          sponsorRemainingSessions,
          reason: `Live sessions unavailable: sponsored TestUSD balance ${balance.toString()} < ${SESSION_BUDGET.toString()}`,
        };
      }
    } catch (err) {
      return {
        status: 'Unknown',
        lastCheckedAt,
        hardwareDispatchAvailable,
        liveSessionsAvailable: false,
        sponsorRemainingSessions,
        reason: `Buyer capacity check failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    return {
      status,
      lastCheckedAt,
      hardwareDispatchAvailable,
      liveSessionsAvailable: true,
      sponsorRemainingSessions,
    };
  }

  function toPublicView(
    rec: PersistedVisitorSession,
    availability: JudgeAvailabilitySnapshot,
  ): PublicVisitorSessionView {
    return {
      kind: 'live',
      visitorSessionId: rec.visitorSessionId,
      signetSessionId: rec.signetSessionId,
      availability,
      workflowStatus: !availability.liveSessionsAvailable && rec.workflowStatus === 'idle'
        ? 'live_unavailable'
        : rec.workflowStatus,
      remainingAtomic: rec.remainingAtomic,
      spentAtomic: rec.spentAtomic,
      runCount: rec.runCount,
      maxRuns: rec.maxRuns,
      closed: rec.closed,
      explorationResetAt: rec.explorationResetAt,
      proposedDiff: rec.proposedDiff,
      timeline: rec.timeline,
      measurements: rec.measurements,
      capSimulation: rec.capSimulation,
      errorMessage: rec.errorMessage,
    };
  }

  async function createVisitorSession(): Promise<PublicVisitorSessionView> {
    return enqueueExclusive(async () => {
      const avail = await getAvailability();
      if (!avail.liveSessionsAvailable) {
        throw Error(avail.reason ?? 'Live sessions unavailable');
      }

      const resolved = await readEnsProfileRecords(options.labName, options.ensReader, {
        requireContracts: true,
        ...options.policy,
      });
      const { token, guard } = await verifyResolvedGuardAndToken(options.chain, resolved);

      const visitorSessionId = randomBytes(16).toString('hex');
      const openOperationId = `judge-open-${randomUUID()}`;
      const purchaseDir = join(storeDir, 'purchases', visitorSessionId);
      const workspaceDir = join(storeDir, 'workspaces', visitorSessionId);

      // Persist session + operation intent BEFORE submitting Signet transactions
      const initial: PersistedVisitorSession = {
        version: 1,
        visitorSessionId,
        createdAt: new Date().toISOString(),
        openOperationId,
        purchaseDir,
        workspaceDir,
        allowanceAtomic: SESSION_BUDGET.toString(),
        remainingAtomic: SESSION_BUDGET.toString(),
        spentAtomic: '0',
        runCount: 0,
        maxRuns: 2,
        closed: false,
        workflowStatus: 'idle',
        timeline: [
          {
            id: randomUUID(),
            at: new Date().toISOString(),
            kind: 'state',
            title: 'Allocating isolated 0.06 TestUSD mandate',
            detail: `Persisted open operation intent ${openOperationId}`,
          },
        ],
        measurements: [],
      };
      await saveVisitor(initial);

      try {
        const opened = await openBoundedBuyerSession({
          chain: options.chain,
          token,
          guard,
          sessionTtlSeconds,
        });

        const ledger = await readLedger();
        ledger.sessionsCreated += 1;
        ledger.allocatedAtomic = (BigInt(ledger.allocatedAtomic) + SESSION_BUDGET).toString();
        await atomicWriteJson(ledgerPath, ledger);

        initial.signetSessionId = opened.sessionId.toString();
        initial.signetSessionExpiresAt = opened.expiresAt.toString();
        initial.openTxHash = opened.hash;
        initial.timeline.push({
          id: randomUUID(),
          at: new Date().toISOString(),
          kind: 'payment',
          title: `Opened Signet Session ${opened.sessionId.toString()}`,
          detail: `Escrowed ${SESSION_BUDGET.toString()} atomic TestUSD (2-run cap, ${BLE_ADV_AMOUNT.toString()}/test)`,
        });
        await saveVisitor(initial);

        const nextAvail = await getAvailability();
        return toPublicView(initial, nextAvail);
      } catch (err) {
        initial.workflowStatus = 'failed';
        initial.errorMessage = err instanceof Error ? err.message : String(err);
        await saveVisitor(initial);
        throw err;
      }
    });
  }

  async function getVisitorSession(visitorSessionId: string): Promise<PublicVisitorSessionView> {
    const rec = await readVisitorOrThrow(visitorSessionId);
    const avail = await getAvailability();
    return toPublicView(rec, avail);
  }

  async function startWorkflow(
    visitorSessionId: string,
    customRunner?: (ctx: JudgeWorkflowContext) => Promise<void>,
  ): Promise<PublicVisitorSessionView> {
    const existingInFlight = inFlightWorkflows.get(visitorSessionId);
    if (existingInFlight) {
      await existingInFlight;
      return getVisitorSession(visitorSessionId);
    }

    const runPromise = (async () => {
      const rec = await readVisitorOrThrow(visitorSessionId);
      const runner = customRunner ?? options.runWorkflow;
      if (!runner) {
        throw Error('Hosted agent workflow runner is not configured');
      }

      if (rec.workflowStatus === 'running' || rec.workflowStatus === 'completed') {
        return;
      }

      const workflowId = randomUUID();
      rec.workflowStatus = 'running';
      rec.workflowId = workflowId;
      rec.errorMessage = undefined;
      rec.timeline.push({
        id: randomUUID(),
        at: new Date().toISOString(),
        kind: 'state',
        title: 'Workflow started',
        detail: `Persisted workflow ${workflowId} on Signet Session ${rec.signetSessionId ?? 'pending'}`,
      });
      await saveVisitor(rec);

      await enqueueExclusive(async () => {
        let current = await readVisitorOrThrow(visitorSessionId);
        const persistUpdate = async (patch: Partial<PersistedVisitorSession>) => {
          current = await readVisitorOrThrow(visitorSessionId);
          const merged = { ...current, ...patch };
          await saveVisitor(merged);
          current = merged;
          return merged;
        };
        const appendTimeline = async (event: Omit<JudgeTimelineEvent, 'id' | 'at'>) => {
          current = await readVisitorOrThrow(visitorSessionId);
          current.timeline.push({
            ...event,
            id: randomUUID(),
            at: new Date().toISOString(),
          });
          await saveVisitor(current);
        };

        try {
          await runner({ session: current, persistUpdate, appendTimeline });
          current = await readVisitorOrThrow(visitorSessionId);
          if (current.workflowStatus === 'running') {
            current.workflowStatus = 'completed';
            await saveVisitor(current);
          }
        } catch (err) {
          current = await readVisitorOrThrow(visitorSessionId);
          current.workflowStatus = 'failed';
          current.errorMessage = err instanceof Error ? err.message : String(err);
          current.timeline.push({
            id: randomUUID(),
            at: new Date().toISOString(),
            kind: 'error',
            title: 'Workflow stopped',
            detail: current.errorMessage,
          });
          await saveVisitor(current);
        }
      });
    })();

    inFlightWorkflows.set(visitorSessionId, runPromise);
    try {
      await runPromise;
    } finally {
      inFlightWorkflows.delete(visitorSessionId);
    }

    return getVisitorSession(visitorSessionId);
  }

  async function resetExploration(visitorSessionId: string): Promise<PublicVisitorSessionView> {
    const rec = await readVisitorOrThrow(visitorSessionId);
    // Start over resets local exploration metadata ONLY; never erases paid journals or replenishes mandate.
    rec.explorationResetAt = new Date().toISOString();
    rec.timeline.push({
      id: randomUUID(),
      at: rec.explorationResetAt,
      kind: 'state',
      title: 'Exploration view reset',
      detail: 'Cleared local view state while preserving paid Signet journals and remaining mandate balance.',
    });
    await saveVisitor(rec);
    return getVisitorSession(visitorSessionId);
  }

  async function closeVisitorSession(visitorSessionId: string): Promise<PublicVisitorSessionView> {
    return enqueueExclusive(async () => {
      const rec = await readVisitorOrThrow(visitorSessionId);
      if (!rec.signetSessionId) throw Error('Visitor session has no Signet session ID');
      const res = await buyerCloseSession({
        name: options.labName,
        ensReader: options.ensReader,
        chain: options.chain,
        sessionId: BigInt(rec.signetSessionId),
      });
      rec.closed = true;
      rec.remainingAtomic = '0';
      rec.timeline.push({
        id: randomUUID(),
        at: new Date().toISOString(),
        kind: 'payment',
        title: `Closed Signet Session ${rec.signetSessionId}`,
        detail: `Returned ${res.returnedAmount} atomic TestUSD (tx ${res.hash})`,
      });
      await saveVisitor(rec);
      return getVisitorSession(visitorSessionId);
    });
  }

  async function claimVisitorTimeout(visitorSessionId: string, runId: string): Promise<PublicVisitorSessionView> {
    return enqueueExclusive(async () => {
      const rec = await readVisitorOrThrow(visitorSessionId);
      const res = await buyerClaimTimeout({
        name: options.labName,
        ensReader: options.ensReader,
        chain: options.chain,
        runId: BigInt(runId),
      });
      rec.timeline.push({
        id: randomUUID(),
        at: new Date().toISOString(),
        kind: 'payment',
        title: `Claimed lease timeout on Run ${runId}`,
        detail: `Reclaimed reserved fee via claimTimeout (tx ${res.hash})`,
      });
      await saveVisitor(rec);
      return getVisitorSession(visitorSessionId);
    });
  }

  async function checkThirdAttemptCap(
    visitorSessionId: string,
    params: { image: RunImageSelection; build?: BuiltBuildRef; admittedSha256?: string },
  ): Promise<PublicVisitorSessionView> {
    return enqueueExclusive(async () => {
      const rec = await readVisitorOrThrow(visitorSessionId);
      if (!rec.signetSessionId) throw Error('Visitor session has no Signet session ID');
      const cap = await simulateThirdAttemptCap({
        name: options.labName,
        ensReader: options.ensReader,
        chain: options.chain,
        sessionId: BigInt(rec.signetSessionId),
        image: params.image,
        build: params.build,
        admittedSha256: params.admittedSha256,
        fetcher,
        policy: options.policy,
      });
      rec.capSimulation = {
        revertData: cap.returnData ?? '0xcd270357',
        revertName: cap.decodedError ?? 'RunCapExceeded',
        quoteHash: cap.quoteHash,
        calldata: cap.calldata,
        blockHeight: cap.observedHeight !== null ? String(cap.observedHeight) : undefined,
      };
      rec.timeline.push({
        id: randomUUID(),
        at: new Date().toISOString(),
        kind: 'payment',
        title: '3rd-attempt simulation rejected at cap',
        detail: `Simulated ${cap.decodedError} (${cap.returnData}) with ${cap.sessionAvailable} TestUSD remaining and zero broadcast`,
      });
      await saveVisitor(rec);
      return getVisitorSession(visitorSessionId);
    });
  }

  return {
    storeDir,
    enqueueExclusive,
    getAvailability,
    createVisitorSession,
    getVisitorSession,
    readVisitorRecord: readVisitorOrThrow,
    saveVisitorRecord: saveVisitor,
    startWorkflow,
    resetExploration,
    closeVisitorSession,
    claimVisitorTimeout,
    checkThirdAttemptCap,
  };
}

async function readJsonBody(request: IncomingMessage, maxBytes = 64 * 1024): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > maxBytes) throw Error('Request body too large');
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw Error('Expected JSON object body');
  }
  return parsed as Record<string, unknown>;
}

function sendJson(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status);
  response.end(JSON.stringify(body));
}

export function createJudgeHttpServer(options: {
  judgeService: ReturnType<typeof createJudgeService>;
  allowedOrigin?: string;
  handleMcp?: (request: IncomingMessage, response: ServerResponse) => Promise<void>;
}) {
  const allowedOrigin = options.allowedOrigin ?? '*';

  return createServer(async (request, response) => {
    try {
      response.setHeader('access-control-allow-origin', allowedOrigin);
      response.setHeader('access-control-allow-methods', 'GET, POST, DELETE, OPTIONS');
      response.setHeader('access-control-allow-headers', 'content-type, mcp-session-id, accept');
      response.setHeader('access-control-expose-headers', 'mcp-session-id');
      response.setHeader('cache-control', 'no-store');

      if (request.method === 'OPTIONS') {
        response.writeHead(204);
        response.end();
        return;
      }

      const urlPath = (request.url ?? '/').split('?')[0];

      if (options.handleMcp && urlPath === '/mcp') {
        await options.handleMcp(request, response);
        return;
      }

      response.setHeader('content-type', 'application/json');

      if (request.method === 'GET' && urlPath === '/api/availability') {
        const avail = await options.judgeService.getAvailability();
        sendJson(response, 200, avail);
        return;
      }

      if (request.method === 'POST' && urlPath === '/api/sessions') {
        try {
          const created = await options.judgeService.createVisitorSession();
          sendJson(response, 201, created);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const status = msg.includes('Live sessions unavailable') ? 503 : 400;
          sendJson(response, status, { error: msg });
        }
        return;
      }

      const sessionMatch = urlPath.match(/^\/api\/sessions\/([0-9a-f]{32})(?:\/(start|reset|close|claim-timeout|cap-check))?$/);
      if (sessionMatch) {
        const [, visitorSessionId, action] = sessionMatch;
        if (request.method === 'GET' && !action) {
          const view = await options.judgeService.getVisitorSession(visitorSessionId);
          sendJson(response, 200, view);
          return;
        }
        if (request.method === 'POST' && action === 'start') {
          const view = await options.judgeService.startWorkflow(visitorSessionId);
          sendJson(response, 200, view);
          return;
        }
        if (request.method === 'POST' && action === 'reset') {
          const view = await options.judgeService.resetExploration(visitorSessionId);
          sendJson(response, 200, view);
          return;
        }
        if (request.method === 'POST' && action === 'close') {
          const view = await options.judgeService.closeVisitorSession(visitorSessionId);
          sendJson(response, 200, view);
          return;
        }
        if (request.method === 'POST' && action === 'claim-timeout') {
          const body = await readJsonBody(request);
          if (typeof body.runId !== 'string' || !/^\d+$/.test(body.runId)) {
            sendJson(response, 400, { error: 'runId integer string is required' });
            return;
          }
          const view = await options.judgeService.claimVisitorTimeout(visitorSessionId, body.runId);
          sendJson(response, 200, view);
          return;
        }
        if (request.method === 'POST' && action === 'cap-check') {
          const body = await readJsonBody(request);
          const image = (body.image as RunImageSelection | undefined) ?? 'buggy';
          const view = await options.judgeService.checkThirdAttemptCap(visitorSessionId, {
            image,
            build: body.build as BuiltBuildRef | undefined,
            admittedSha256: typeof body.admittedSha256 === 'string' ? body.admittedSha256 : undefined,
          });
          sendJson(response, 200, view);
          return;
        }
      }

      sendJson(response, 404, { error: 'Not found' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Internal error';
      const status = msg.startsWith('Unknown visitor session') ? 404 : 500;
      if (!response.headersSent) {
        sendJson(response, status, { error: msg });
      } else if (!response.writableEnded) {
        response.end();
      }
    }
  });
}
