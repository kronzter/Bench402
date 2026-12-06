import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { schnorr } from "@noble/curves/secp256k1.js";
import type { Address, Hex } from "viem";
import type { BuyerChainAdapter } from "../src/buyer.ts";
import type { EnsReader } from "../src/discovery.ts";
import { createLabHttpServer } from "../src/lab-service.ts";
import {
  createJudgeHttpServer,
  createJudgeService,
} from "../src/judge-service.ts";
import { createSignetGasReadyCheck } from "../src/signet-preflight.ts";
import { createCachedRunnerHealthProbe } from "../src/status.ts";

const TOKEN = "0x1a5bb9e9a5bbafc2798252174244488252ec132e" as Address;
const GUARD = "0xef65be3595288ea84e261c83da91c860bc411094" as Address;
const LAB = "0x588311914d94e9dbef6e4d63961899ac8804dd37" as Address;
const BUYER = "0x791dac27b928c6e5d44aed88e1e47521a16f1eb4" as Address;

function makeEnsReader(endpoint: string): EnsReader {
  return {
    async getChainId() {
      return 11155111;
    },
    async hasReceivingAddress() {
      return true;
    },
    async getEnsText({ key }) {
      if (key === "agent-endpoint[http]") return endpoint;
      if (key === "agent-context") {
        return JSON.stringify({
          service: "bench402",
          benchId: "bench402-01",
          recipe: "ble.adv",
          chainId: 0x54434849,
          token: TOKEN,
          guard: GUARD,
        });
      }
      return null;
    },
    async getEnsAddress() {
      return LAB;
    },
  };
}

function makeFakeChain(state: {
  balance: bigint;
  allowance?: bigint;
  nextSessionId?: bigint;
  sessions?: Map<
    string,
    {
      buyer: Address;
      available: bigint;
      expiresAt: bigint;
      runCount: number;
      liveReservations: number;
      closed: boolean;
    }
  >;
  runs?: Map<
    string,
    { sessionId: bigint; leaseDeadline: bigint; status: number }
  >;
  openCalls?: string[];
  closeCalls?: string[];
  timeoutCalls?: string[];
}): BuyerChainAdapter {
  const sessions = state.sessions ?? new Map();
  const runs = state.runs ?? new Map();
  let allowance = state.allowance ?? 0n;
  let nextSession = state.nextSessionId ?? 10n;
  let chainTime = 1800000000n;

  return {
    chainId: 0x54434849n,
    buyerAddress: BUYER,
    async getChainTime() {
      return chainTime;
    },
    async getTokenDecimals() {
      return 6;
    },
    async getTokenBalance() {
      return state.balance;
    },
    async getTokenAllowance() {
      return allowance;
    },
    async getGuardConfig() {
      return { token: TOKEN, lab: LAB, leaseDuration: 240n };
    },
    async getSession(_guard, sessionId) {
      return (
        sessions.get(sessionId.toString()) ?? {
          buyer: BUYER,
          available: 0n,
          expiresAt: 0n,
          runCount: 0,
          liveReservations: 0,
          closed: true,
        }
      );
    },
    async getRun(_guard, runId) {
      return (
        runs.get(runId.toString()) ?? {
          sessionId: 0n,
          leaseDeadline: 0n,
          status: 0,
        }
      );
    },
    async approveToken(_token, _spender, amount) {
      allowance = amount;
      return { hash: "0x" + "aa".repeat(32) };
    },
    async openSession(_guard, expiresAt, opId) {
      state.openCalls?.push(opId);
      const sessionId = nextSession++;
      state.balance -= 60000n;
      allowance = 0n;
      sessions.set(sessionId.toString(), {
        buyer: BUYER,
        available: 60000n,
        expiresAt,
        runCount: 0,
        liveReservations: 0,
        closed: false,
      });
      return {
        hash: "0x" + "bb".repeat(32),
        sessionId,
        budget: 60000n,
        expiresAt,
      };
    },
    async reserve() {
      throw Error("reserve not used directly in fake chain test");
    },
    async claimTimeout(_guard, runId, opId) {
      state.timeoutCalls?.push(opId);
      const r = runs.get(runId.toString());
      if (r) r.status = 4;
      return { hash: "0x" + "cc".repeat(32) };
    },
    async closeSession(_guard, sessionId, opId) {
      state.closeCalls?.push(opId);
      const s = sessions.get(sessionId.toString());
      const returnedAmount = s ? s.available : 0n;
      if (s) {
        s.available = 0n;
        s.closed = true;
      }
      return { hash: "0x" + "dd".repeat(32), returnedAmount };
    },
    async simulateReserve() {
      return {
        to: GUARD,
        from: BUYER,
        calldata: "0x1234" as Hex,
        height: 2100500,
        blockTime: chainTime,
        status: 0,
        returnData: "0xcd270357" as Hex,
        decodedError: "RunCapExceeded",
      };
    },
  };
}

test("lab GET /health preserves ENS fields and incorporates fresh runner health (Available, Busy, Offline, Unknown)", async () => {
  let runnerState: "READY" | "BUSY" | "UNAVAILABLE" | "THROW" = "READY";
  const server = createLabHttpServer({
    hardwareDispatchAvailable: true,
    checkRunnerHealth: async () => {
      if (runnerState === "THROW") throw Error("serial probe failed");
      return { status: runnerState, checkedAt: "2026-12-06T07:00:00.000Z" };
    },
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  try {
    const readHealth = async () =>
      (await fetch(`http://127.0.0.1:${port}/health`)).json() as Promise<
        Record<string, unknown>
      >;

    let h = await readHealth();
    assert.equal(h.service, "bench402");
    assert.equal(h.benchId, "bench402-01");
    assert.equal(h.recipe, "ble.adv");
    assert.equal(h.hardwareDispatchAvailable, true);
    assert.equal(h.availability, "Available");
    assert.equal(h.lastCheckedAt, "2026-12-06T07:00:00.000Z");

    runnerState = "BUSY";
    h = await readHealth();
    assert.equal(h.availability, "Busy");

    runnerState = "UNAVAILABLE";
    h = await readHealth();
    assert.equal(h.availability, "Offline");

    runnerState = "THROW";
    h = await readHealth();
    assert.equal(h.availability, "Unknown");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("judge-service reports Live sessions unavailable when healthy bench lacks sponsorship or has unresolved signer ops", async () => {
  const dir = await mkdtemp(join(tmpdir(), "judge-svc-avail-"));
  const opsDir = join(dir, "ops");
  try {
    const labHealthServer = createLabHttpServer({
      hardwareDispatchAvailable: true,
      checkRunnerHealth: async () => ({
        status: "READY",
        checkedAt: "2026-12-06T07:00:00.000Z",
      }),
    });
    await new Promise<void>((resolve) =>
      labHealthServer.listen(0, "127.0.0.1", resolve),
    );
    const port = (labHealthServer.address() as { port: number }).port;
    const healthUrl = `https://127.0.0.1:${port}/health`;

    const chain = makeFakeChain({ balance: 40000n });
    const svc = createJudgeService({
      storeDir: join(dir, "judge"),
      operationsDir: opsDir,
      labName: "bench402.eth",
      ensReader: makeEnsReader(healthUrl),
      chain,
      maxSponsoredSessions: 2,
      fetcher: (async () =>
        new Response(
          JSON.stringify({
            service: "bench402",
            benchId: "bench402-01",
            recipe: "ble.adv",
            hardwareDispatchAvailable: true,
            availability: "Available",
            lastCheckedAt: "2026-12-06T07:00:00.000Z",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        )) as typeof fetch,
    });

    const lowFunds = await svc.getAvailability();
    assert.equal(lowFunds.status, "Available");
    assert.equal(lowFunds.liveSessionsAvailable, false);
    assert.match(lowFunds.reason ?? "", /Live sessions unavailable/i);

    await assert.rejects(
      () => svc.createVisitorSession(),
      /Live sessions unavailable/i,
    );

    // Fund buyer, then simulate an unresolved signer journal blocking allocation
    chain.getTokenBalance = async () => 120000n;
    const funded = await svc.getAvailability();
    assert.equal(funded.liveSessionsAvailable, true);

    const { mkdir } = await import("node:fs/promises");
    await mkdir(opsDir, { recursive: true });
    await writeFile(
      join(opsDir, "pending-op.intent.json"),
      JSON.stringify({
        operationId: "pending-op",
        mode: "guard-tx",
        pubKey: "buyer-key",
      }),
    );
    await writeFile(
      join(opsDir, "pending-op.signed.json"),
      JSON.stringify({
        operationId: "pending-op",
        mode: "guard-tx",
        pubKey: "buyer-key",
        sender: BUYER,
        hash: "0x" + "11".repeat(32),
      }),
    );

    const blockedByOp = await svc.getAvailability();
    assert.equal(blockedByOp.liveSessionsAvailable, false);
    assert.match(blockedByOp.reason ?? "", /unresolved/i);

    await new Promise<void>((resolve) =>
      labHealthServer.close(() => resolve()),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("session isolation, timeout ownership and inspection after sponsorship exhaustion", async () => {
  const dir = await mkdtemp(join(tmpdir(), "bench402-observer-"));
  try {
    const timeoutCalls: string[] = [];
    const runs = new Map([
      ["77", { sessionId: 10n, leaseDeadline: 1799999999n, status: 1 }],
    ]);
    const svc = createJudgeService({
      storeDir: join(dir, "judge"),
      operationsDir: join(dir, "ops"),
      labName: "bench402.eth",
      ensReader: makeEnsReader("https://bench402.kronzter.dev/health"),
      chain: makeFakeChain({ balance: 120000n, runs, timeoutCalls }),
      fetcher: healthyFetch,
      maxSponsoredSessions: 2,
    });
    const a = await svc.createVisitorSession();
    const b = await svc.createVisitorSession();
    assert.notEqual(a.visitorSessionId, b.visitorSessionId);
    assert.equal((await svc.getAvailability()).liveSessionsAvailable, false);
    assert.equal(
      (await svc.getVisitorSession(a.visitorSessionId)).workflowStatus,
      "idle",
    );
    await assert.rejects(
      svc.claimVisitorTimeout(b.visitorSessionId, "77"),
      /does not belong/,
    );
    assert.equal(timeoutCalls.length, 0);
    await svc.claimVisitorTimeout(a.visitorSessionId, "77");
    assert.equal(timeoutCalls.length, 1);
    assert.equal(
      typeof (svc as unknown as Record<string, unknown>).startWorkflow,
      "undefined",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

const healthyFetch = (async () =>
  new Response(
    JSON.stringify({
      service: "bench402",
      benchId: "bench402-01",
      recipe: "ble.adv",
      hardwareDispatchAvailable: true,
      availability: "Available",
    }),
  )) as typeof fetch;

test("saved opening operation IDs reach chain writes and committed opens recover after restart", async () => {
  const dir = await mkdtemp(join(tmpdir(), "bench402-open-recovery-"));
  try {
    const openCalls: string[] = [];
    const chain = makeFakeChain({ balance: 180000n, openCalls });
    const options = {
      storeDir: join(dir, "judge"),
      operationsDir: join(dir, "ops"),
      labName: "bench402.eth",
      ensReader: makeEnsReader("https://bench402.kronzter.dev/health"),
      chain,
      fetcher: healthyFetch,
      maxSponsoredSessions: 3,
    };
    const svc = createJudgeService(options);
    const a = await svc.createVisitorSession();
    const rec = await svc.readVisitorRecord(a.visitorSessionId);
    assert.equal(openCalls[0], rec.openOperationId);
    const { mkdir, writeFile } = await import("node:fs/promises");
    await mkdir(options.operationsDir, { recursive: true });
    await writeFile(
      join(options.operationsDir, `${rec.openOperationId}.complete.json`),
      JSON.stringify({
        state: "committed",
        receipt: { status: 1 },
        sessionId: rec.signetSessionId,
        expiresAt: rec.signetSessionExpiresAt,
        hash: rec.openTxHash,
      }),
    );
    rec.signetSessionId = undefined;
    await svc.saveVisitorRecord(rec);
    const restarted = createJudgeService(options);
    const recovered = await restarted.getVisitorSession(a.visitorSessionId);
    assert.equal(recovered.signetSessionId, a.signetSessionId);
    assert.equal(openCalls.length, 1);
    assert.equal(
      (await restarted.getAvailability()).sponsorRemainingSessions,
      2,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("observer reconciles pending and settled runs, retains RF evidence and reads chain while bench is offline", async () => {
  const dir = await mkdtemp(join(tmpdir(), "bench402-refresh-"));
  try {
    const { mkdir, writeFile } = await import("node:fs/promises");
    const runs = new Map([
      ["77", { sessionId: 10n, leaseDeadline: 1800000240n, status: 1 }],
    ]);
    let offline = false;
    const fetcher = (async (input: string | URL | Request) => {
      if (offline) return new Response("", { status: 530 });
      if (String(input).endsWith("/health")) return healthyFetch(input);
      return new Response(
        JSON.stringify({
          status: "completed",
          record: {
            outcome: "FAIL",
            finding: { code: "ADV_NAME_MISSING", detail: "Name absent" },
            capture: { primaryPackets: [{ payloadHex: "020106" }] },
            uart: { excerpt: "advertising started" },
          },
          settlement: { txHash: "0xterminal" },
        }),
      );
    }) as typeof fetch;
    const svc = createJudgeService({
      storeDir: join(dir, "judge"),
      operationsDir: join(dir, "ops"),
      labName: "bench402.eth",
      ensReader: makeEnsReader("https://bench402.kronzter.dev/health"),
      chain: makeFakeChain({ balance: 180000n, runs }),
      fetcher,
    });
    const visitor = await svc.createVisitorSession();
    const rec = await svc.readVisitorRecord(visitor.visitorSessionId);
    await mkdir(rec.purchaseDir, { recursive: true });
    await writeFile(
      join(rec.purchaseDir, "job.purchase.json"),
      JSON.stringify({
        jobId: "p2-refresh-01",
        sessionId: visitor.signetSessionId,
        admittedSha256: "e".repeat(64),
      }),
    );
    await writeFile(
      join(rec.purchaseDir, "job.reserved.json"),
      JSON.stringify({ runId: "77", reserveTx: "0xreserve" }),
    );
    const pending = await svc.getVisitorSession(visitor.visitorSessionId);
    assert.equal(pending.measurements[0].paymentState, "reserved");
    assert.equal(pending.measurements[0].outcome, "FAIL");
    runs.get("77")!.status = 2;
    offline = true;
    const settled = await svc.getVisitorSession(visitor.visitorSessionId);
    assert.equal(settled.measurements[0].paymentState, "settled");
    assert.equal(settled.measurements[0].primaryHex, "020106");
    assert.equal(settled.spentAtomic, "20000");
    assert.equal(settled.workflowStatus, "idle"); // A paid FAIL alone is not a completed repair loop.
    assert.equal(settled.availability.status, "Offline");
    runs.get("77")!.status = 4;
    assert.equal(
      (await svc.getVisitorSession(visitor.visitorSessionId)).measurements[0]
        .paymentState,
      "refunded",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("createSignetGasReadyCheck rejects underfunded or locked VTXOs before session allocation", async () => {
  const dir = await mkdtemp(join(tmpdir(), "bench402-gas-preflight-"));
  try {
    const buyerPubKey = Buffer.from(
      schnorr.getPublicKey(Uint8Array.from(Buffer.from("11".repeat(32), "hex"))),
    ).toString("hex");
    const labPubKey = Buffer.from(
      schnorr.getPublicKey(Uint8Array.from(Buffer.from("22".repeat(32), "hex"))),
    ).toString("hex");
    let buyerVtxos: Array<{ amount: string; spent?: boolean; locked?: boolean }> = [
      { amount: "5000", spent: true, locked: false },
      { amount: "1999", spent: false, locked: false },
      { amount: "10000", spent: false, locked: true },
    ];
    let labVtxos: Array<{ amount: string; spent?: boolean; locked?: boolean }> = [
      { amount: "3000", spent: false, locked: false },
    ];

    const checkGasReady = createSignetGasReadyCheck(
      {
        async getAddressVtxos(pubKey: string) {
          return {
            vtxos: pubKey === buyerPubKey ? buyerVtxos : labVtxos,
          };
        },
      },
      buyerPubKey,
      labPubKey,
    );

    const openCalls: string[] = [];
    const svc = createJudgeService({
      storeDir: join(dir, "judge"),
      operationsDir: join(dir, "ops"),
      labName: "bench402.eth",
      ensReader: makeEnsReader("https://bench402.kronzter.dev/health"),
      chain: makeFakeChain({ balance: 180000n, openCalls }),
      fetcher: healthyFetch,
      checkGasReady,
    });

    const lowGasAvail = await svc.getAvailability();
    assert.equal(lowGasAvail.status, "Available");
    assert.equal(lowGasAvail.liveSessionsAvailable, false);
    assert.match(lowGasAvail.reason ?? "", /gas|sats|1999/i);

    await assert.rejects(() => svc.createVisitorSession(), /gas|sats|1999/i);
    assert.equal(openCalls.length, 0);

    // Buyer meets 2000-sat floor, but lab drops below floor
    buyerVtxos = [{ amount: "2000", spent: false, locked: false }];
    labVtxos = [{ amount: "1500", spent: false, locked: false }];
    const labLowAvail = await svc.getAvailability();
    assert.equal(labLowAvail.liveSessionsAvailable, false);
    assert.match(labLowAvail.reason ?? "", /lab.*sats|1500/i);

    // Both funded >= 2000 sats
    labVtxos = [{ amount: "2000", spent: false, locked: false }];
    const readyAvail = await svc.getAvailability();
    assert.equal(readyAvail.liveSessionsAvailable, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("createCachedRunnerHealthProbe caches 30s, deduplicates concurrent calls, and skips while dispatch lock is held", async () => {
  let now = 1_000_000;
  let dispatchActive = false;
  let healthCalls = 0;
  let releaseProbe: (() => void) | null = null;
  let nextOutcome: "READY" | "THROW" = "READY";

  const probe = createCachedRunnerHealthProbe({
    ttlMs: 30_000,
    nowMs: () => now,
    benchJobs: {
      async isDispatchActive() {
        return dispatchActive;
      },
      async health() {
        healthCalls += 1;
        if (nextOutcome === "THROW") {
          return {
            kind: "error",
            reason: "serial link dropped",
            stderr: "",
            exitCode: 1,
            signal: null,
          };
        }
        if (releaseProbe) {
          await new Promise<void>((resolve) => {
            const done = resolve;
            const prev = releaseProbe;
            releaseProbe = () => {
              prev?.();
              done();
            };
          });
        }
        return {
          kind: "ok",
          status: "READY",
          stderr: "",
          record: {
            version: 1,
            source: "hardware",
            command: "health",
            benchId: "bench402-01",
            status: "READY",
          },
        };
      },
    },
  });

  // Single-flight: two concurrent probes invoke health() once
  releaseProbe = () => {};
  const p1 = probe();
  const p2 = probe();
  await new Promise((r) => setTimeout(r, 10));
  releaseProbe();
  releaseProbe = null;
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(healthCalls, 1);
  assert.equal(r1.status, "READY");
  assert.equal(r2.status, "READY");

  // Cached within 30s TTL
  now += 15_000;
  const cached = await probe();
  assert.equal(healthCalls, 1);
  assert.equal(cached.status, "READY");

  // Dispatch lock active skips runner probe even after TTL expiry
  now += 20_000;
  dispatchActive = true;
  const duringRun = await probe();
  assert.equal(healthCalls, 1);
  assert.equal(duringRun.status, "BUSY");

  // After dispatch completes and TTL expired, error is not cached
  dispatchActive = false;
  nextOutcome = "THROW";
  await assert.rejects(() => probe(), /serial link dropped/);
  assert.equal(healthCalls, 2);

  nextOutcome = "READY";
  const recovered = await probe();
  assert.equal(healthCalls, 3);
  assert.equal(recovered.status, "READY");
});
