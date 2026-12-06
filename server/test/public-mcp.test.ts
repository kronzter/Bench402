import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Address, Hex } from "viem";
import type { BuyerChainAdapter } from "../src/buyer.ts";
import type { EnsReader } from "../src/discovery.ts";
import {
  createJudgeHttpServer,
  createJudgeService,
} from "../src/judge-service.ts";
import { createPublicMcpHandler } from "../src/public-mcp.ts";
import { PINNED_EXAMPLE_BASE } from "../src/bench-record.ts";

const TOKEN = "0x1a5bb9e9a5bbafc2798252174244488252ec132e" as Address;
const GUARD = "0xef65be3595288ea84e261c83da91c860bc411094" as Address;
const LAB = "0x588311914d94e9dbef6e4d63961899ac8804dd37" as Address;
const BUYER = "0x791dac27b928c6e5d44aed88e1e47521a16f1eb4" as Address;

function makeMockEns(): EnsReader {
  return {
    async getChainId() {
      return 11155111;
    },
    async hasReceivingAddress() {
      return true;
    },
    async getEnsText({ key }) {
      if (key === "agent-endpoint[http]")
        return "https://bench402.kronzter.dev/health";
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

function makeFakeChain(balance = 180000n): BuyerChainAdapter {
  let nextSession = 20n;
  const sessions = new Map<
    string,
    {
      buyer: Address;
      available: bigint;
      expiresAt: bigint;
      runCount: number;
      liveReservations: number;
      closed: boolean;
    }
  >();
  return {
    chainId: 0x54434849n,
    buyerAddress: BUYER,
    async getChainTime() {
      return 1800000000n;
    },
    async getTokenDecimals() {
      return 6;
    },
    async getTokenBalance() {
      return balance;
    },
    async getTokenAllowance() {
      return 60000n;
    },
    async getGuardConfig() {
      return { token: TOKEN, lab: LAB, leaseDuration: 240n };
    },
    async getSession(_g, sid) {
      return (
        sessions.get(sid.toString()) ?? {
          buyer: BUYER,
          available: 60000n,
          expiresAt: 1800003600n,
          runCount: 0,
          liveReservations: 0,
          closed: false,
        }
      );
    },
    async getRun() {
      return { sessionId: 20n, leaseDeadline: 1800000240n, status: 2 };
    },
    async approveToken() {
      return { hash: "0x" + "aa".repeat(32) };
    },
    async openSession(_g, expiresAt) {
      const sid = nextSession++;
      balance -= 60000n;
      sessions.set(sid.toString(), {
        buyer: BUYER,
        available: 60000n,
        expiresAt,
        runCount: 0,
        liveReservations: 0,
        closed: false,
      });
      return {
        hash: "0x" + "bb".repeat(32),
        sessionId: sid,
        budget: 60000n,
        expiresAt,
      };
    },
    async reserve() {
      return {
        hash: "0x" + "cc".repeat(32),
        runId: 1n,
        sessionId: 20n,
        leaseDeadline: 1800000240n,
        quoteHash: ("0x" + "11".repeat(32)) as Hex,
      };
    },
    async claimTimeout() {
      return { hash: "0x" + "dd".repeat(32) };
    },
    async closeSession() {
      return { hash: "0x" + "ee".repeat(32), returnedAmount: 60000n };
    },
    async simulateReserve() {
      return {
        to: GUARD,
        from: BUYER,
        calldata: "0x" as Hex,
        blockTime: 1800000000n,
        status: 0,
        returnData: "0xcd270357" as Hex,
        decodedError: "RunCapExceeded",
      };
    },
  };
}

test("Streamable HTTP MCP supports initialize, tools/list, isolated sessions, calls, reconnect, and DELETE expiry", async () => {
  const dir = await mkdtemp(join(tmpdir(), "public-mcp-"));
  try {
    const labFetcher: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/health")) {
        return new Response(
          JSON.stringify({
            service: "bench402",
            benchId: "bench402-01",
            recipe: "ble.adv",
            hardwareDispatchAvailable: true,
            availability: "Available",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.endsWith("/builds")) {
        return new Response(
          JSON.stringify({
            version: 1,
            command: "build",
            buildId: "build-a1",
            base: PINNED_EXAMPLE_BASE,
            diffSha256:
              "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
            status: "ADMITTED",
            imageSha256: "e".repeat(64),
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw Error(`Unexpected URL in test fetcher: ${url}`);
    };

    const chain = makeFakeChain();
    const ensReader = makeMockEns();
    const judgeService = createJudgeService({
      storeDir: join(dir, "judge"),
      operationsDir: join(dir, "ops"),
      labName: "bench402.eth",
      ensReader,
      chain,
      fetcher: labFetcher,
      maxSponsoredSessions: 3,
    });

    const mcpHandler = createPublicMcpHandler({
      judgeService,
      labName: "bench402.eth",
      ensReader,
      chain,
      buildAuthToken: "secret-build-tok",
      fetcher: labFetcher,
      redactedSecrets: ["secret-build-tok"],
    });

    const server = createJudgeHttpServer({
      judgeService,
      handleMcp: mcpHandler,
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const port = (server.address() as { port: number }).port;
    const mcpUrl = `http://127.0.0.1:${port}/mcp`;

    try {
      // 1. Initialize Client A
      const initA = await fetch(mcpUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: "2025-03-26" },
        }),
      });
      assert.equal(initA.status, 200);
      const sessionA = initA.headers.get("mcp-session-id");
      assert.ok(sessionA && /^[0-9a-f]{32}$/.test(sessionA));

      // 2. Initialize Client B (isolated mandate)
      const initB = await fetch(mcpUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {},
        }),
      });
      assert.equal(initB.status, 200);
      const sessionB = initB.headers.get("mcp-session-id");
      assert.ok(sessionB && sessionB !== sessionA);

      // 3. Tool discovery on Client A
      const listA = await fetch(mcpUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "mcp-session-id": sessionA,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
      });
      const listBody = (await listA.json()) as {
        result: { tools: Array<{ name: string }> };
      };
      const toolNames = listBody.result.tools.map((t) => t.name);
      assert.deepEqual(toolNames, [
        "resolve_lab",
        "precheck_firmware",
        "run_on_hardware",
        "get_recorded_evidence",
        "get_session",
        "check_run_cap",
        "claim_timeout",
        "close_session",
      ]);

      // 4. Client A calls resolve_lab -> bound to session 20; Client B -> bound to session 21
      const resA = await fetch(mcpUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "mcp-session-id": sessionA,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "resolve_lab", arguments: {} },
        }),
      });
      const bodyA = (await resA.json()) as {
        result: { structuredContent: { session: { sessionId: string } } };
      };
      assert.equal(bodyA.result.structuredContent.session.sessionId, "20");

      const resB = await fetch(mcpUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "mcp-session-id": sessionB,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "resolve_lab", arguments: {} },
        }),
      });
      const bodyB = (await resB.json()) as {
        result: { structuredContent: { session: { sessionId: string } } };
      };
      assert.equal(bodyB.result.structuredContent.session.sessionId, "21");

      // 5. Client A calls precheck_firmware; Client B cannot reuse Client A's buildId!
      const preA = await fetch(mcpUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "mcp-session-id": sessionA,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: { name: "precheck_firmware", arguments: { diff: "" } },
        }),
      });
      const preABody = (await preA.json()) as {
        result: { isError: boolean; structuredContent: { buildId: string } };
      };
      assert.equal(preABody.result.isError, false);
      assert.equal(preABody.result.structuredContent.buildId, "build-a1");

      const leakTryB = await fetch(mcpUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "mcp-session-id": sessionB,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 5,
          method: "tools/call",
          params: {
            name: "run_on_hardware",
            arguments: { buildId: "build-a1" },
          },
        }),
      });
      const leakBody = (await leakTryB.json()) as {
        result: { isError: boolean; content: Array<{ text: string }> };
      };
      assert.equal(leakBody.result.isError, true);
      assert.match(leakBody.result.content[0].text, /Unknown buildId/i);

      // A network failure after identity persistence must never manufacture a new purchase.
      async function callA(name: string, args: Record<string, unknown> = {}) {
        const response = await fetch(mcpUrl, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "mcp-session-id": sessionA!,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 99,
            method: "tools/call",
            params: { name, arguments: args },
          }),
        });
        return (await response.json()).result;
      }
      const failedRun = await callA("run_on_hardware", { buildId: "build-a1" });
      assert.equal(failedRun.isError, true);
      const firstJobs = (await callA("get_session")).structuredContent;
      const originalJob = firstJobs.jobs["e".repeat(64)].jobId;
      assert.match(firstJobs.observerPath, /^\/live\?session=[0-9a-f]{32}$/);
      await callA("run_on_hardware", { buildId: "build-a1" });
      assert.equal(
        (await callA("get_session")).structuredContent.jobs["e".repeat(64)]
          .jobId,
        originalJob,
      );
      assert.equal(
        (
          await callA("run_on_hardware", {
            buildId: "build-a1",
            jobId: "p2-new-wrong",
          })
        ).isError,
        true,
      );
      const smuggled = await callA("run_on_hardware", {
        buildId: "build-a1",
        imageSha256: "f".repeat(64),
      });
      assert.equal(smuggled.isError, true);
      const invalid = await callA("get_session", { sessionId: "21" });
      assert.equal(invalid.isError, true);

      // 6. Reconnect after server restart using same Mcp-Session-Id
      await new Promise<void>((resolve) => server.close(() => resolve()));
      const restartedMcp = createPublicMcpHandler({
        judgeService,
        labName: "bench402.eth",
        ensReader,
        chain,
        buildAuthToken: "secret-build-tok",
        fetcher: labFetcher,
      });
      const server2 = createJudgeHttpServer({
        judgeService,
        handleMcp: restartedMcp,
      });
      await new Promise<void>((resolve) =>
        server2.listen(0, "127.0.0.1", resolve),
      );
      const port2 = (server2.address() as { port: number }).port;
      const mcpUrl2 = `http://127.0.0.1:${port2}/mcp`;

      try {
        const reconnectRes = await fetch(mcpUrl2, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "mcp-session-id": sessionA,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 6,
            method: "tools/call",
            params: { name: "get_recorded_evidence", arguments: {} },
          }),
        });
        assert.equal(reconnectRes.status, 200);
        const evBody = (await reconnectRes.json()) as {
          result: { structuredContent: { paidFail: { jobId: string } } };
        };
        assert.equal(
          evBody.result.structuredContent.paidFail.jobId,
          "p2-m3-live-fail-01",
        );

        const recovery = await fetch(mcpUrl2, {method:'POST',headers:{'content-type':'application/json','mcp-session-id':sessionA!},body:JSON.stringify({jsonrpc:'2.0',id:61,method:'tools/call',params:{name:'get_session',arguments:{}}})});
        assert.equal((await recovery.json()).result.structuredContent.jobs['e'.repeat(64)].jobId,originalJob);

        // 7. DELETE /mcp expires handle -> subsequent calls return 404
        const delRes = await fetch(mcpUrl2, {
          method: "DELETE",
          headers: { "mcp-session-id": sessionA },
        });
        assert.equal(delRes.status, 200);

        const expiredRes = await fetch(mcpUrl2, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "mcp-session-id": sessionA,
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/list" }),
        });
        assert.equal(expiredRes.status, 404);
      } finally {
        await new Promise<void>((resolve) => server2.close(() => resolve()));
      }
    } catch (err) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      throw err;
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Streamable HTTP MCP serves read-only recorded evidence independently when bench host is offline", async () => {
  const dir = await mkdtemp(join(tmpdir(), "public-mcp-offline-"));
  try {
    const offlineFetcher: typeof fetch = async () => {
      throw Error("ECONNREFUSED bench host offline");
    };
    const chain = makeFakeChain();
    const ensReader = makeMockEns();
    const judgeService = createJudgeService({
      storeDir: join(dir, "judge"),
      operationsDir: join(dir, "ops"),
      labName: "bench402.eth",
      ensReader,
      chain,
      fetcher: offlineFetcher,
    });
    const mcpHandler = createPublicMcpHandler({
      judgeService,
      labName: "bench402.eth",
      ensReader,
      chain,
      buildAuthToken: "secret-build-tok",
      fetcher: offlineFetcher,
    });
    const server = createJudgeHttpServer({
      judgeService,
      handleMcp: mcpHandler,
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const port = (server.address() as { port: number }).port;
    const mcpUrl = `http://127.0.0.1:${port}/mcp`;

    try {
      const init = await fetch(mcpUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {},
        }),
      });
      assert.equal(init.status, 200);
      const sid = init.headers.get("mcp-session-id")!;
      const ev = await fetch(mcpUrl, {
        method: "POST",
        headers: { "content-type": "application/json", "mcp-session-id": sid },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "get_recorded_evidence", arguments: {} },
        }),
      });
      assert.equal(ev.status, 200);
      const body = (await ev.json()) as {
        result: {
          structuredContent: {
            offlineMode: boolean;
            paidFail: { jobId: string };
          };
        };
      };
      assert.equal(body.result.structuredContent.offlineMode, true);
      assert.equal(
        body.result.structuredContent.paidFail.jobId,
        "p2-m3-live-fail-01",
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
