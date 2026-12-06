import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { Address } from "viem";
import {
  REPO_ROOT,
  type RunImageSelection,
  type BuiltBuildRef,
} from "./bench-record.ts";
import {
  buyerClaimTimeout,
  buyerCloseSession,
  openBoundedBuyerSession,
  simulateThirdAttemptCap,
  verifyResolvedGuardAndToken,
  type BuyerChainAdapter,
} from "./buyer.ts";
import {
  readEnsProfileRecords,
  type DiscoveryPolicy,
  type EnsReader,
} from "./discovery.ts";
import { listSignerOperations, syncDir } from "./operations.ts";
import { BLE_ADV_AMOUNT, SESSION_BUDGET } from "./runs-protocol.ts";
import type { PublicAvailabilityStatus } from "./lab-service.ts";

export const DEFAULT_JUDGE_STORE_DIR = resolve(
  REPO_ROOT,
  "server/.judge-service",
);

export interface JudgeTimelineEvent {
  id: string;
  at: string;
  kind: "tool" | "state" | "diff" | "measurement" | "payment" | "error";
  title: string;
  detail: string;
  payload?: Record<string, unknown>;
}

export interface JudgeMeasurementSummary {
  jobId: string;
  runId?: string;
  outcome: "PASS" | "FAIL" | "INFRA_ERROR" | "BUSY";
  findingCode: string;
  findingDetail: string;
  flashedSha256?: string;
  admittedSha256?: string;
  primaryHex?: string;
  uartExcerpt?: string;
  paymentState?:
    "reserved" | "settled" | "refunded" | "pending" | "timeout_claimable";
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
  openExpiresAt?: string;
  openGuard?: Address;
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
  workflowStatus: "idle" | "running" | "completed" | "failed";
  workflowId?: string;
  explorationResetAt?: string;
  proposedDiff?: string;
  timeline: JudgeTimelineEvent[];
  measurements: JudgeMeasurementSummary[];
  capSimulation?: JudgeCapSimulation;
  errorMessage?: string;
}

export interface PublicVisitorSessionView {
  kind: "live";
  visitorSessionId: string;
  signetSessionId?: string;
  availability: JudgeAvailabilitySnapshot;
  workflowStatus:
    "idle" | "running" | "completed" | "failed" | "live_unavailable";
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

async function atomicWriteJson(
  targetPath: string,
  value: unknown,
): Promise<void> {
  await mkdir(dirname(targetPath), { recursive: true, mode: 0o700 });
  const tmpPath = `${targetPath}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(tmpPath, JSON.stringify(value, null, 2) + "\n", {
    mode: 0o600,
  });
  await rename(tmpPath, targetPath);
  await syncDir(dirname(targetPath));
}

async function readJsonOrNull<T>(filePath: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(filePath, "utf8")) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

async function hasUnresolvedOperations(
  operationsDir: string,
  signerPubKey?: string,
): Promise<boolean> {
  if (signerPubKey) {
    const ops = await listSignerOperations(operationsDir, signerPubKey);
    return ops.some((op) => op.status !== "completed");
  }
  let entries: string[];
  try {
    entries = await readdir(operationsDir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
  for (const file of entries) {
    if (!file.endsWith(".intent.json") && !file.endsWith(".signed.json"))
      continue;
    const base = file.replace(/\.(intent|signed)\.json$/, "");
    const complete = await readJsonOrNull<{
      state?: string;
      receipt?: { status?: number };
    }>(join(operationsDir, `${base}.complete.json`));
    if (
      !complete ||
      complete.state !== "committed" ||
      complete.receipt?.status !== 1
    ) {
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
}) {
  const storeDir = options.storeDir ?? DEFAULT_JUDGE_STORE_DIR;
  const visitorsDir = join(storeDir, "visitors");
  const ledgerPath = join(storeDir, "judge-state.json");
  const fetcher = options.fetcher ?? fetch;
  const maxSponsoredSessions = options.maxSponsoredSessions ?? 3;
  const sessionTtlSeconds = options.sessionTtlSeconds ?? 3600;

  let exclusiveQueue: Promise<unknown> = Promise.resolve();
  let bootPromise: Promise<void> | undefined;

  async function enqueueExclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = exclusiveQueue.then(fn, fn);
    exclusiveQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function ensureBootReconciled(): Promise<void> {
    if (bootPromise) return bootPromise;
    bootPromise = (async () => {
      await mkdir(visitorsDir, { recursive: true, mode: 0o700 });
      const files = await readdir(visitorsDir);
      for (const file of files) {
        if (!file.endsWith(".json")) continue;
        const rec = await readJsonOrNull<PersistedVisitorSession>(
          join(visitorsDir, file),
        );
        if (!rec) continue;
        // Recover only verified completed writes. Unknown writes never authorize a replacement.
        if (!rec.signetSessionId && rec.openGuard) {
          const proof = await readJsonOrNull<{
            state: string;
            receipt: { status: number };
            sessionId: string;
            expiresAt: string;
            hash: string;
          }>(
            join(options.operationsDir, `${rec.openOperationId}.complete.json`),
          );
          if (
            proof?.state === "committed" &&
            proof.receipt?.status === 1 &&
            proof.sessionId
          ) {
            const session = await options.chain.getSession(
              rec.openGuard,
              BigInt(proof.sessionId),
            );
            if (
              session.buyer.toLowerCase() !==
              options.chain.buyerAddress.toLowerCase()
            )
              throw Error("Recovered session buyer mismatch");
            rec.signetSessionId = proof.sessionId;
            rec.signetSessionExpiresAt = proof.expiresAt;
            rec.openTxHash = proof.hash;
            rec.workflowStatus = "idle";
            rec.errorMessage = undefined;
          }
        }
        if (rec.workflowStatus === "running") rec.workflowStatus = "idle";
        await atomicWriteJson(join(visitorsDir, file), rec);
      }
    })();
    try {
      await bootPromise;
    } catch (error) {
      bootPromise = undefined;
      throw error;
    }
  }

  async function readLedger(): Promise<JudgeLedgerState> {
    const files = await readdir(visitorsDir);
    const sessionsCreated = files.filter((file) =>
      /^[0-9a-f]{32}\.json$/.test(file),
    ).length;
    return {
      version: 1,
      sessionsCreated,
      allocatedAtomic: (BigInt(sessionsCreated) * SESSION_BUDGET).toString(),
    };
  }

  async function readVisitorOrThrow(
    visitorSessionId: string,
  ): Promise<PersistedVisitorSession> {
    await ensureBootReconciled();
    if (!/^[0-9a-f]{32}$/.test(visitorSessionId)) {
      throw Error("Invalid visitorSessionId");
    }
    const rec = await readJsonOrNull<PersistedVisitorSession>(
      join(visitorsDir, `${visitorSessionId}.json`),
    );
    if (!rec) {
      throw Error(`Unknown visitor session ${visitorSessionId}`);
    }
    return rec;
  }

  async function saveVisitor(
    rec: PersistedVisitorSession,
  ): Promise<PersistedVisitorSession> {
    await atomicWriteJson(
      join(visitorsDir, `${rec.visitorSessionId}.json`),
      rec,
    );
    return rec;
  }

  async function getAvailability(): Promise<JudgeAvailabilitySnapshot> {
    await ensureBootReconciled();
    const now = new Date().toISOString();
    const ledger = await readLedger();
    const sponsorRemainingSessions = Math.max(
      0,
      maxSponsoredSessions - ledger.sessionsCreated,
    );

    let resolved;
    try {
      resolved = await readEnsProfileRecords(
        options.labName,
        options.ensReader,
        {
          requireContracts: true,
          ...options.policy,
        },
      );
    } catch (err) {
      return {
        status: "Unknown",
        lastCheckedAt: now,
        hardwareDispatchAvailable: null,
        liveSessionsAvailable: false,
        sponsorRemainingSessions,
        reason: `ENS discovery failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    let status: PublicAvailabilityStatus = "Unknown";
    let hardwareDispatchAvailable: boolean | null = null;
    let lastCheckedAt = now;
    let healthReason: string | undefined;

    try {
      const res = await fetcher(resolved.endpoint, {
        signal: AbortSignal.timeout(8000),
        redirect: "error",
      });
      if (!res.ok) {
        status = "Offline";
        healthReason = `Lab /health returned HTTP ${res.status}`;
      } else {
        const body = (await res.json()) as Record<string, unknown>;
        if (
          body?.service !== "bench402" ||
          body?.benchId !== "bench402-01" ||
          body?.recipe !== "ble.adv" ||
          typeof body?.hardwareDispatchAvailable !== "boolean"
        ) {
          status = "Unknown";
          healthReason = "Lab /health payload failed identity validation";
        } else {
          hardwareDispatchAvailable = body.hardwareDispatchAvailable;
          if (typeof body.lastCheckedAt === "string")
            lastCheckedAt = body.lastCheckedAt;
          if (
            body.availability === "Available" ||
            body.availability === "Busy" ||
            body.availability === "Offline" ||
            body.availability === "Unknown"
          ) {
            status = body.availability;
          } else {
            status = body.hardwareDispatchAvailable ? "Available" : "Offline";
          }
          if (!body.hardwareDispatchAvailable) {
            healthReason = "Hardware dispatch is disabled on the bench host";
          }
        }
      }
    } catch (err) {
      status = "Offline";
      healthReason = `Lab /health unreachable: ${err instanceof Error ? err.message : String(err)}`;
    }

    if (status === "Offline" || status === "Unknown") {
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
        reason:
          "Live sessions unavailable: sponsored visitor session allowance exhausted",
      };
    }

    try {
      const visitors = await readdir(visitorsDir);
      for (const file of visitors.filter((f) => f.endsWith(".json"))) {
        const rec = await readJsonOrNull<PersistedVisitorSession>(
          join(visitorsDir, file),
        );
        if (rec && !rec.signetSessionId)
          return {
            status,
            lastCheckedAt,
            hardwareDispatchAvailable,
            liveSessionsAvailable: false,
            sponsorRemainingSessions,
            reason:
              "Live sessions unavailable: pending session opening requires reconciliation",
          };
      }
      if (
        await hasUnresolvedOperations(
          options.operationsDir,
          options.signerPubKey,
        )
      ) {
        return {
          status,
          lastCheckedAt,
          hardwareDispatchAvailable,
          liveSessionsAvailable: false,
          sponsorRemainingSessions,
          reason:
            "Live sessions unavailable: buyer signer has unresolved operation requiring reconciliation",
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
            reason: `Live sessions unavailable: ${gas.detail ?? "insufficient test sats for gas"}`,
          };
        }
      }

      const { token } = await verifyResolvedGuardAndToken(
        options.chain,
        resolved,
      );
      const balance = await options.chain.getTokenBalance(
        token,
        options.chain.buyerAddress,
      );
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
        status: "Unknown",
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
      kind: "live",
      visitorSessionId: rec.visitorSessionId,
      signetSessionId: rec.signetSessionId,
      availability,
      workflowStatus:
        !rec.signetSessionId &&
        !availability.liveSessionsAvailable &&
        rec.workflowStatus === "idle"
          ? "live_unavailable"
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
        throw Error(avail.reason ?? "Live sessions unavailable");
      }

      const resolved = await readEnsProfileRecords(
        options.labName,
        options.ensReader,
        {
          requireContracts: true,
          ...options.policy,
        },
      );
      const { token, guard } = await verifyResolvedGuardAndToken(
        options.chain,
        resolved,
      );

      const visitorSessionId = randomBytes(16).toString("hex");
      const openOperationId = `judge-open-${randomUUID()}`;
      const purchaseDir = join(storeDir, "purchases", visitorSessionId);
      const workspaceDir = join(storeDir, "workspaces", visitorSessionId);

      // Persist session + operation intent BEFORE submitting Signet transactions
      const initial: PersistedVisitorSession = {
        version: 1,
        visitorSessionId,
        createdAt: new Date().toISOString(),
        openOperationId,
        openGuard: guard,
        openExpiresAt: (
          (await options.chain.getChainTime()) + BigInt(sessionTtlSeconds)
        ).toString(),
        purchaseDir,
        workspaceDir,
        allowanceAtomic: SESSION_BUDGET.toString(),
        remainingAtomic: SESSION_BUDGET.toString(),
        spentAtomic: "0",
        runCount: 0,
        maxRuns: 2,
        closed: false,
        workflowStatus: "idle",
        timeline: [
          {
            id: randomUUID(),
            at: new Date().toISOString(),
            kind: "state",
            title: "Allocating isolated 0.06 TestUSD mandate",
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
          operationId: initial.openOperationId,
          expiresAt: BigInt(initial.openExpiresAt!),
        });

        const ledger = await readLedger();
        await atomicWriteJson(ledgerPath, ledger);

        initial.signetSessionId = opened.sessionId.toString();
        initial.signetSessionExpiresAt = opened.expiresAt.toString();
        initial.openTxHash = opened.hash;
        initial.timeline.push({
          id: randomUUID(),
          at: new Date().toISOString(),
          kind: "payment",
          title: `Opened Signet Session ${opened.sessionId.toString()}`,
          detail: `Escrowed ${SESSION_BUDGET.toString()} atomic TestUSD (2-run cap, ${BLE_ADV_AMOUNT.toString()}/test)`,
        });
        await saveVisitor(initial);

        const nextAvail = await getAvailability();
        return toPublicView(initial, nextAvail);
      } catch (err) {
        initial.workflowStatus = "failed";
        initial.errorMessage = err instanceof Error ? err.message : String(err);
        await saveVisitor(initial);
        throw err;
      }
    });
  }

  async function getVisitorSession(
    visitorSessionId: string,
  ): Promise<PublicVisitorSessionView> {
    const rec = await readVisitorOrThrow(visitorSessionId);
    if (rec.signetSessionId) {
      let files: string[] = [];
      try {
        files = await readdir(rec.purchaseDir);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
      for (const file of files.filter((f) => f.endsWith(".purchase.json"))) {
        const intent = await readJsonOrNull<{
          jobId: string;
          admittedSha256: string;
          sessionId: string;
        }>(join(rec.purchaseDir, file));
        if (!intent || intent.sessionId !== rec.signetSessionId) continue;
        const reserved = await readJsonOrNull<{
          runId: string;
          reserveTx: string;
        }>(
          join(
            rec.purchaseDir,
            file.replace(".purchase.json", ".reserved.json"),
          ),
        );
        try {
          const profile = await readEnsProfileRecords(
            options.labName,
            options.ensReader,
            { requireContracts: true, ...options.policy },
          );
          const { guard } = await verifyResolvedGuardAndToken(
            options.chain,
            profile,
          );
          const [session, run, chainTime, remoteResult] = await Promise.all([
            options.chain.getSession(guard, BigInt(rec.signetSessionId)),
            reserved
              ? options.chain.getRun(guard, BigInt(reserved.runId))
              : Promise.resolve(null),
            options.chain.getChainTime(),
            fetcher(`${profile.runsUrl}/${encodeURIComponent(intent.jobId)}`, {
              signal: AbortSignal.timeout(8000),
              redirect: "error",
            })
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null),
          ]);
          if (run && run.sessionId !== BigInt(rec.signetSessionId))
            throw Error("Run session mismatch");
          const state = {
            session: { ...session, available: session.available.toString() },
            run,
            chainTime,
            remote: remoteResult,
          };
          if (state.session) {
            rec.runCount = state.session.runCount;
            rec.remainingAtomic = state.session.available;
            rec.closed = state.session.closed;
            // Available excludes live reservations; spent reflects terminal valid measurements only.
          }
          const remote = state.remote as
            | {
                record?: {
                  outcome: JudgeMeasurementSummary["outcome"];
                  finding?: { code: string; detail: string };
                  flashedSha256?: string;
                  capture?: { primaryPackets?: Array<{ payloadHex: string }> };
                  uart?: { excerpt: string };
                };
                settlement?: { txHash?: string };
                status?: string;
              }
            | undefined;
          const cachePath = join(
            rec.purchaseDir,
            `${intent.jobId}.observer.json`,
          );
          const cached = await readJsonOrNull<{
            record?: NonNullable<typeof remote>["record"];
            terminalTx?: string;
          }>(cachePath);
          const record = remote?.record ?? cached?.record;
          if (remote?.record)
            await atomicWriteJson(cachePath, {
              record: remote.record,
              terminalTx: remote.settlement?.txHash ?? cached?.terminalTx,
            });
          const status = state.run?.status;
          const measurement: JudgeMeasurementSummary = {
            jobId: intent.jobId,
            runId: reserved?.runId,
            outcome: record?.outcome ?? "BUSY",
            findingCode: record?.finding?.code ?? "PENDING",
            findingDetail: record?.finding?.detail ?? "Measurement is pending",
            admittedSha256: intent.admittedSha256,
            flashedSha256: record?.flashedSha256,
            primaryHex: record?.capture?.primaryPackets?.[0]?.payloadHex,
            uartExcerpt: record?.uart?.excerpt,
            reserveTx: reserved?.reserveTx,
            paymentState:
              status === 2
                ? "settled"
                : status === 3 || status === 4
                  ? "refunded"
                  : state.run &&
                      BigInt(state.chainTime) >= BigInt(state.run.leaseDeadline)
                    ? "timeout_claimable"
                    : reserved
                      ? "reserved"
                      : "pending",
            terminalTx: remote?.settlement?.txHash ?? cached?.terminalTx,
          };
          rec.timeline.push({
            id: `observe-${intent.jobId}`,
            at: rec.createdAt,
            kind: "measurement",
            title: `${intent.jobId}: ${remote?.status ?? "awaiting bench"} / ${measurement.paymentState}`,
            detail: measurement.findingDetail,
          });
          const i = rec.measurements.findIndex((m) => m.jobId === intent.jobId);
          if (i < 0) rec.measurements.push(measurement);
          else rec.measurements[i] = measurement;
        } catch {
          const previous = rec.measurements.find(
            (m) => m.jobId === intent.jobId,
          );
          if (!previous)
            rec.measurements.push({
              jobId: intent.jobId,
              runId: reserved?.runId,
              outcome: "BUSY",
              findingCode: "PENDING",
              findingDetail:
                "Status unavailable; reconcile the original job before retrying.",
              paymentState: "pending",
            });
        }
      }
      rec.spentAtomic = (
        BigInt(
          rec.measurements.filter((m) => m.paymentState === "settled").length,
        ) * BLE_ADV_AMOUNT
      ).toString();
      if (rec.measurements.length)
        rec.workflowStatus = rec.measurements.some((m) =>
          ["pending", "reserved", "timeout_claimable"].includes(
            m.paymentState ?? "pending",
          ),
        )
          ? "running"
          : rec.measurements.some(
                (m) => m.outcome === "FAIL" && m.paymentState === "settled",
              ) &&
              rec.measurements.some(
                (m) => m.outcome === "PASS" && m.paymentState === "settled",
              )
            ? "completed"
            : "idle";
    }
    const avail = await getAvailability();
    return toPublicView(rec, avail);
  }

  async function resetExploration(
    visitorSessionId: string,
  ): Promise<PublicVisitorSessionView> {
    const rec = await readVisitorOrThrow(visitorSessionId);
    // Start over resets local exploration metadata ONLY; never erases paid journals or replenishes mandate.
    rec.explorationResetAt = new Date().toISOString();
    rec.timeline.push({
      id: randomUUID(),
      at: rec.explorationResetAt,
      kind: "state",
      title: "Exploration view reset",
      detail:
        "Cleared local view state while preserving paid Signet journals and remaining mandate balance.",
    });
    await saveVisitor(rec);
    return getVisitorSession(visitorSessionId);
  }

  async function closeVisitorSession(
    visitorSessionId: string,
  ): Promise<PublicVisitorSessionView> {
    return enqueueExclusive(async () => {
      const rec = await readVisitorOrThrow(visitorSessionId);
      if (!rec.signetSessionId)
        throw Error("Visitor session has no Signet session ID");
      const res = await buyerCloseSession({
        name: options.labName,
        ensReader: options.ensReader,
        chain: options.chain,
        sessionId: BigInt(rec.signetSessionId),
        operationId: `close-${visitorSessionId}`,
      });
      rec.closed = true;
      rec.remainingAtomic = "0";
      rec.timeline.push({
        id: randomUUID(),
        at: new Date().toISOString(),
        kind: "payment",
        title: `Closed Signet Session ${rec.signetSessionId}`,
        detail: `Returned ${res.returnedAmount} atomic TestUSD (tx ${res.hash})`,
      });
      await saveVisitor(rec);
      return getVisitorSession(visitorSessionId);
    });
  }

  async function claimVisitorTimeout(
    visitorSessionId: string,
    runId: string,
  ): Promise<PublicVisitorSessionView> {
    return enqueueExclusive(async () => {
      const rec = await readVisitorOrThrow(visitorSessionId);
      if (!rec.signetSessionId || !/^\d+$/.test(runId))
        throw Error("Invalid session or run ID");
      const resolved = await readEnsProfileRecords(
        options.labName,
        options.ensReader,
        { requireContracts: true, ...options.policy },
      );
      const { guard } = await verifyResolvedGuardAndToken(
        options.chain,
        resolved,
      );
      const run = await options.chain.getRun(guard, BigInt(runId));
      if (run.sessionId !== BigInt(rec.signetSessionId))
        throw Error("Run does not belong to this visitor session");
      const res = await buyerClaimTimeout({
        name: options.labName,
        ensReader: options.ensReader,
        chain: options.chain,
        runId: BigInt(runId),
        operationId: `timeout-${visitorSessionId}-${runId}`,
      });
      rec.timeline.push({
        id: randomUUID(),
        at: new Date().toISOString(),
        kind: "payment",
        title: `Claimed lease timeout on Run ${runId}`,
        detail: `Reclaimed reserved fee via claimTimeout (tx ${res.hash})`,
      });
      await saveVisitor(rec);
      return getVisitorSession(visitorSessionId);
    });
  }

  async function checkThirdAttemptCap(
    visitorSessionId: string,
    params: {
      image: RunImageSelection;
      build?: BuiltBuildRef;
      admittedSha256?: string;
    },
  ): Promise<PublicVisitorSessionView> {
    return enqueueExclusive(async () => {
      const rec = await readVisitorOrThrow(visitorSessionId);
      if (!rec.signetSessionId)
        throw Error("Visitor session has no Signet session ID");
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
        revertData: cap.returnData ?? "0xcd270357",
        revertName: cap.decodedError ?? "RunCapExceeded",
        quoteHash: cap.quoteHash,
        calldata: cap.calldata,
        blockHeight:
          cap.observedHeight !== null ? String(cap.observedHeight) : undefined,
      };
      rec.timeline.push({
        id: randomUUID(),
        at: new Date().toISOString(),
        kind: "payment",
        title: "3rd-attempt simulation rejected at cap",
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
    resetExploration,
    closeVisitorSession,
    claimVisitorTimeout,
    checkThirdAttemptCap,
  };
}

async function readJsonBody(
  request: IncomingMessage,
  maxBytes = 64 * 1024,
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > maxBytes) throw Error("Request body too large");
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw Error("Expected JSON object body");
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
  handleMcp?: (
    request: IncomingMessage,
    response: ServerResponse,
  ) => Promise<void>;
}) {
  const allowedOrigin = options.allowedOrigin ?? "*";

  return createServer(async (request, response) => {
    try {
      response.setHeader("access-control-allow-origin", allowedOrigin);
      response.setHeader(
        "access-control-allow-methods",
        "GET, POST, DELETE, OPTIONS",
      );
      response.setHeader(
        "access-control-allow-headers",
        "content-type, mcp-session-id, accept",
      );
      response.setHeader("access-control-expose-headers", "mcp-session-id");
      response.setHeader("cache-control", "no-store");

      if (request.method === "OPTIONS") {
        response.writeHead(204);
        response.end();
        return;
      }

      const urlPath = (request.url ?? "/").split("?")[0];

      if (options.handleMcp && urlPath === "/mcp") {
        await options.handleMcp(request, response);
        return;
      }

      response.setHeader("content-type", "application/json");

      if (request.method === "GET" && urlPath === "/api/availability") {
        const avail = await options.judgeService.getAvailability();
        sendJson(response, 200, avail);
        return;
      }

      if (request.method === "POST" && urlPath === "/api/sessions") {
        try {
          const created = await options.judgeService.createVisitorSession();
          sendJson(response, 201, created);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const status = msg.includes("Live sessions unavailable") ? 503 : 400;
          sendJson(response, status, { error: msg });
        }
        return;
      }

      const sessionMatch = urlPath.match(
        /^\/api\/sessions\/([0-9a-f]{32})(?:\/(reset|close|claim-timeout|cap-check))?$/,
      );
      if (sessionMatch) {
        const [, visitorSessionId, action] = sessionMatch;
        if (request.method === "GET" && !action) {
          const view =
            await options.judgeService.getVisitorSession(visitorSessionId);
          sendJson(response, 200, view);
          return;
        }
        if (request.method === "POST" && action === "reset") {
          const view =
            await options.judgeService.resetExploration(visitorSessionId);
          sendJson(response, 200, view);
          return;
        }
        if (request.method === "POST" && action === "close") {
          const view =
            await options.judgeService.closeVisitorSession(visitorSessionId);
          sendJson(response, 200, view);
          return;
        }
        if (request.method === "POST" && action === "claim-timeout") {
          const body = await readJsonBody(request);
          if (typeof body.runId !== "string" || !/^\d+$/.test(body.runId)) {
            sendJson(response, 400, {
              error: "runId integer string is required",
            });
            return;
          }
          const view = await options.judgeService.claimVisitorTimeout(
            visitorSessionId,
            body.runId,
          );
          sendJson(response, 200, view);
          return;
        }
        if (request.method === "POST" && action === "cap-check") {
          const body = await readJsonBody(request);
          const image =
            (body.image as RunImageSelection | undefined) ?? "buggy";
          const view = await options.judgeService.checkThirdAttemptCap(
            visitorSessionId,
            {
              image,
              build: body.build as BuiltBuildRef | undefined,
              admittedSha256:
                typeof body.admittedSha256 === "string"
                  ? body.admittedSha256
                  : undefined,
            },
          );
          sendJson(response, 200, view);
          return;
        }
      }

      sendJson(response, 404, { error: "Not found" });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Internal error";
      const status = msg.startsWith("Unknown visitor session") ? 404 : 500;
      if (!response.headersSent) {
        sendJson(response, status, { error: msg });
      } else if (!response.writableEnded) {
        response.end();
      }
    }
  });
}
