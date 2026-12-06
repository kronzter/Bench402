import { Ajv2020 } from "ajv/dist/2020.js";
import { PUBLIC_MCP_TOOLS } from "../../shared/mcp-tools.ts";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, join, resolve } from "node:path";
import {
  PINNED_EXAMPLE_BASE,
  REPO_ROOT,
  generateJobId,
  validateJobId,
} from "./bench-record.ts";
import {
  buyHardwareRun,
  precheckFirmware,
  verifyResolvedGuardAndToken,
  type BuyerChainAdapter,
} from "./buyer.ts";
import {
  resolveLab,
  type DiscoveryPolicy,
  type EnsReader,
} from "./discovery.ts";
import type { createJudgeService } from "./judge-service.ts";
import { syncDir } from "./operations.ts";
import {
  BLE_ADV_EXPECTED_NAME,
  BLE_ADV_RECIPE,
  BLE_ADV_WINDOW_MS,
} from "./runs-protocol.ts";

interface PersistedMcpSession {
  version: 1;
  mcpSessionId: string;
  visitorSessionId?: string;
  signetSessionId?: string;
  purchaseDir: string;
  offlineMode: boolean;
  createdAt: string;
  expiresAt: string;
  closed: boolean;
  jobs?: Record<string, { jobId: string; buildId: string }>;
  cachedBuilds: Record<
    string,
    { buildId: string; base: string; diffSha256: string; imageSha256: string }
  >;
}

function sanitizeText(msg: string, secrets: string[]): string {
  let out = msg;
  for (const s of secrets) {
    if (s && s.length >= 4) out = out.split(s).join("[redacted]");
  }
  return out;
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

export async function loadReadOnlyHistoricalEvidence() {
  const paidFail = await readJsonOrNull<Record<string, unknown>>(
    resolve(REPO_ROOT, "evidence/p2/3/drill-2-paid-fail.json"),
  );
  const refundCapture = await readJsonOrNull<Record<string, unknown>>(
    resolve(REPO_ROOT, "evidence/p2/3/drill-1-capture-interrupted.json"),
  );
  const m4ExampleFail = await readJsonOrNull<Record<string, unknown>>(
    resolve(REPO_ROOT, "evidence/p1/4/local/p1-m4-example-02/result.json"),
  );
  const pub = (paidFail?.publicRun ?? {}) as Record<string, unknown>;
  const rec = (pub.record ?? {}) as Record<string, unknown>;
  const cap = (rec.capture ?? {}) as {
    primaryPackets?: Array<{ payloadHex?: string }>;
  };
  const uart = (rec.uart ?? {}) as { excerpt?: string };

  return {
    benchId: "bench402-01",
    recipe: BLE_ADV_RECIPE,
    expectedName: BLE_ADV_EXPECTED_NAME,
    pinnedBase: PINNED_EXAMPLE_BASE,
    paidFail: {
      jobId: paidFail?.jobId ?? "p2-m3-live-fail-01",
      sessionId: paidFail?.sessionId ?? "3",
      runId: paidFail?.runId ?? "3",
      environment: paidFail?.environment ?? "LIVE_HARDWARE + LIVE_TESTNET",
      outcome: pub.outcome ?? "FAIL",
      finding: pub.finding,
      primaryHex: cap.primaryPackets?.[0]?.payloadHex ?? "020106",
      uartTail:
        typeof uart.excerpt === "string"
          ? uart.excerpt.split("\n").slice(-4).join("\n")
          : "",
      settlement: pub.settlement,
    },
    refundExample: {
      jobId: refundCapture?.jobId ?? "p2-m3-live-refund-03",
      finding: (refundCapture?.publicRun as Record<string, unknown> | undefined)
        ?.finding,
      settlement: (
        refundCapture?.publicRun as Record<string, unknown> | undefined
      )?.settlement,
    },
    exampleBaseline: {
      jobId: m4ExampleFail?.jobId ?? "p1-m4-example-02",
      flashedSha256: m4ExampleFail?.flashedSha256,
      finding: m4ExampleFail?.finding,
    },
  };
}

async function readBodyText(
  request: IncomingMessage,
  maxBytes = 128 * 1024,
): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > maxBytes) throw Error("Request body too large");
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString("utf8").trim();
}

export function createPublicMcpHandler(options: {
  judgeService: ReturnType<typeof createJudgeService>;
  labName: string;
  ensReader: EnsReader;
  chain: BuyerChainAdapter;
  buildAuthToken?: string;
  pinnedBase?: string;
  policy?: DiscoveryPolicy;
  fetcher?: typeof fetch;
  sessionTtlMs?: number;
  redactedSecrets?: string[];
}) {
  const ajv = new Ajv2020({ strict: false });
  const validators = new Map(
    PUBLIC_MCP_TOOLS.map((t) => [t.name, ajv.compile(t.inputSchema)]),
  );
  const sessionQueues = new Map<string, Promise<unknown>>();
  const sessionsDir = join(options.judgeService.storeDir, "mcp-sessions");
  const pinnedBase = options.pinnedBase ?? PINNED_EXAMPLE_BASE;
  const fetcher = options.fetcher ?? fetch;
  const policy: DiscoveryPolicy = { requireContracts: true, ...options.policy };
  const sessionTtlMs = options.sessionTtlMs ?? 60 * 60 * 1000;
  const secrets = [
    options.buildAuthToken ?? "",
    ...(options.redactedSecrets ?? []),
  ];

  async function loadMcpSession(
    id: string,
  ): Promise<PersistedMcpSession | null> {
    if (!/^[0-9a-f]{32}$/.test(id)) return null;
    const rec = await readJsonOrNull<PersistedMcpSession>(
      join(sessionsDir, `${id}.json`),
    );
    if (!rec || rec.closed || Date.parse(rec.expiresAt) <= Date.now()) {
      return null;
    }
    return rec;
  }

  async function saveMcpSession(rec: PersistedMcpSession): Promise<void> {
    await atomicWriteJson(join(sessionsDir, `${rec.mcpSessionId}.json`), rec);
  }

  function writeRpcResponse(
    request: IncomingMessage,
    response: ServerResponse,
    status: number,
    payload: unknown,
    mcpSessionId?: string,
  ) {
    if (mcpSessionId) {
      response.setHeader("mcp-session-id", mcpSessionId);
    }
    const accept = String(request.headers.accept ?? "");
    if (
      accept.includes("text/event-stream") &&
      !accept.includes("application/json")
    ) {
      response.setHeader("content-type", "text/event-stream");
      response.writeHead(status);
      response.end(`event: message\ndata: ${JSON.stringify(payload)}\n\n`);
      return;
    }
    response.setHeader("content-type", "application/json");
    response.writeHead(status);
    response.end(JSON.stringify(payload));
  }

  async function callTool(
    session: PersistedMcpSession,
    name: string,
    rawArgs: Record<string, unknown>,
  ) {
    const validate = validators.get(name);
    if (!validate || !validate(rawArgs))
      throw Error("Unknown tool or invalid arguments for " + name);
    if (
      [
        "get_session",
        "close_session",
        "claim_timeout",
        "check_run_cap",
      ].includes(name)
    ) {
      if (!session.visitorSessionId) {
        if (name !== "get_session")
          throw Error("No live sponsored session; hardware is offline.");
        const structured = {
          offlineMode: true,
          availability: await options.judgeService.getAvailability(),
          jobs: session.jobs ?? {},
        };
        return {
          isError: false,
          content: [{ type: "text", text: JSON.stringify(structured) }],
          structuredContent: structured,
        };
      }
      let view;
      if (name === "close_session")
        view = await options.judgeService.closeVisitorSession(
          session.visitorSessionId,
        );
      else if (name === "claim_timeout")
        view = await options.judgeService.claimVisitorTimeout(
          session.visitorSessionId,
          String(rawArgs.runId),
        );
      else if (name === "check_run_cap") {
        const build = session.cachedBuilds[String(rawArgs.buildId)];
        if (!build) throw Error("Build was not admitted in this MCP session");
        view = await options.judgeService.checkThirdAttemptCap(
          session.visitorSessionId,
          {
            image: "built",
            build: {
              buildId: build.buildId,
              base: build.base,
              diffSha256: build.diffSha256,
            },
            admittedSha256: build.imageSha256,
          },
        );
      } else
        view = await options.judgeService.getVisitorSession(
          session.visitorSessionId,
        );
      const structured = {
        ...view,
        jobs: session.jobs ?? {},
        observerPath: `/live?session=${session.visitorSessionId}`,
      };
      return {
        isError: false,
        content: [{ type: "text", text: JSON.stringify(structured) }],
        structuredContent: structured,
      };
    }
    if (name === "get_recorded_evidence") {
      const evidence = await loadReadOnlyHistoricalEvidence();
      const structured = {
        offlineMode: session.offlineMode,
        ...evidence,
      };
      return {
        isError: false,
        content: [{ type: "text", text: JSON.stringify(structured, null, 2) }],
        structuredContent: structured,
      };
    }

    if (name === "resolve_lab") {
      const requestedName =
        typeof rawArgs.name === "string" && rawArgs.name
          ? rawArgs.name
          : options.labName;
      if (requestedName !== options.labName) {
        throw Error(
          `Refusing unpinned ENS name ${requestedName}; public MCP pins ${options.labName}`,
        );
      }
      if (session.offlineMode) {
        const availability = await options.judgeService.getAvailability();
        const structured = {
          name: options.labName,
          offlineMode: true,
          availability,
          pinnedBase,
          recipe: BLE_ADV_RECIPE,
          expectedName: BLE_ADV_EXPECTED_NAME,
          windowMs: BLE_ADV_WINDOW_MS,
        };
        return {
          isError: false,
          content: [
            { type: "text", text: JSON.stringify(structured, null, 2) },
          ],
          structuredContent: structured,
        };
      }
      const resolved = await resolveLab(
        options.labName,
        options.ensReader,
        fetcher,
        policy,
      );
      const contracts = await verifyResolvedGuardAndToken(
        options.chain,
        resolved,
      );
      const chainSession = await options.chain.getSession(
        contracts.guard,
        BigInt(session.signetSessionId!),
      );
      const structured = {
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
        pinnedBase,
        session: {
          sessionId: session.signetSessionId!,
          available: chainSession.available.toString(),
          expiresAt: chainSession.expiresAt.toString(),
          runCount: chainSession.runCount,
          liveReservations: chainSession.liveReservations,
          closed: chainSession.closed,
        },
      };
      return {
        isError: false,
        content: [{ type: "text", text: JSON.stringify(structured, null, 2) }],
        structuredContent: structured,
      };
    }

    if (name === "precheck_firmware") {
      if (session.offlineMode) {
        throw Error(
          "Bench host is offline; inspect get_recorded_evidence, patch locally, and rerun when online.",
        );
      }
      if (!options.buildAuthToken) {
        throw Error(
          "Build admission token is not configured on this judge service.",
        );
      }
      if (typeof rawArgs.diff !== "string") {
        throw Error("precheck_firmware requires a string diff");
      }
      if (
        rawArgs.base !== undefined &&
        String(rawArgs.base).toLowerCase() !== pinnedBase.toLowerCase()
      ) {
        throw Error(`base must equal pinned commit ${pinnedBase}`);
      }
      const res = await precheckFirmware({
        name: options.labName,
        ensReader: options.ensReader,
        diff: rawArgs.diff,
        base: pinnedBase,
        buildAuthToken: options.buildAuthToken,
        policy,
        fetcher,
      });
      if (res.status === "ADMITTED" && res.buildId && res.imageSha256) {
        session.cachedBuilds[res.buildId] = {
          buildId: res.buildId,
          base: res.base,
          diffSha256: res.diffSha256,
          imageSha256: res.imageSha256,
        };
        await saveMcpSession(session);
        if (session.visitorSessionId) {
          const visitor = await options.judgeService.readVisitorRecord(
            session.visitorSessionId,
          );
          visitor.proposedDiff = rawArgs.diff as string;
          visitor.timeline.push({
            id: randomUUID(),
            at: new Date().toISOString(),
            kind: "diff",
            title: "Firmware admitted",
            detail: `Build ${res.buildId}; SHA-256 ${res.imageSha256}`,
          });
          await options.judgeService.saveVisitorRecord(visitor);
        }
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
        isError: res.status === "UNAVAILABLE",
        content: [{ type: "text", text: JSON.stringify(structured, null, 2) }],
        structuredContent: structured,
      };
    }

    if (name === "run_on_hardware") {
      if (session.offlineMode || !session.signetSessionId) {
        throw Error(
          "Bench host is offline; no paid hardware run can be dispatched right now.",
        );
      }
      if (typeof rawArgs.buildId !== "string" || !rawArgs.buildId) {
        throw Error("run_on_hardware requires buildId from precheck_firmware");
      }
      const cached = session.cachedBuilds[rawArgs.buildId];
      const diffSha256 =
        typeof rawArgs.diffSha256 === "string"
          ? rawArgs.diffSha256.toLowerCase()
          : cached?.diffSha256;
      const imageSha256 =
        typeof rawArgs.imageSha256 === "string"
          ? rawArgs.imageSha256.toLowerCase()
          : cached?.imageSha256;
      if (
        !cached ||
        !diffSha256 ||
        !imageSha256 ||
        diffSha256 !== cached.diffSha256 ||
        imageSha256 !== cached.imageSha256
      ) {
        throw Error(
          `Unknown buildId ${rawArgs.buildId}; run precheck_firmware in this session first`,
        );
      }
      session.jobs ??= {};
      const previous = session.jobs[imageSha256];
      const requestedJob =
        typeof rawArgs.jobId === "string" && rawArgs.jobId
          ? validateJobId(rawArgs.jobId)
          : undefined;
      if (previous && requestedJob && previous.jobId !== requestedJob)
        throw Error(
          "This artifact already has a purchase; resume jobId " +
            previous.jobId,
        );
      const jobId =
        previous?.jobId ??
        requestedJob ??
        generateJobId().replace("p2-m2-", "p2-mcp-");
      if (jobId !== jobId.toLowerCase()) throw Error("jobId must be lowercase");
      const collision = Object.values(session.jobs).find(
        (j) => j.jobId === jobId && j.buildId !== cached.buildId,
      );
      if (collision) throw Error("jobId is already bound to another build");
      session.jobs[imageSha256] = { jobId, buildId: cached.buildId };
      await saveMcpSession(session); // Durable identity precedes quotes, reservations and physical work.
      if (session.visitorSessionId) {
        const visitor = await options.judgeService.readVisitorRecord(
          session.visitorSessionId,
        );
        visitor.workflowStatus = "running";
        if (!visitor.timeline.some((t) => t.payload?.jobId === jobId))
          visitor.timeline.push({
            id: randomUUID(),
            at: new Date().toISOString(),
            kind: "tool",
            title: "Hardware measurement requested",
            detail: `Admitted build ${cached.buildId}; job ${jobId}`,
            payload: { jobId },
          });
        await options.judgeService.saveVisitorRecord(visitor);
      }

      const res = await options.judgeService.enqueueExclusive(() =>
        buyHardwareRun({
          name: options.labName,
          ensReader: options.ensReader,
          chain: options.chain,
          purchaseDir: session.purchaseDir,
          image: "built",
          build: {
            buildId: validateJobId(rawArgs.buildId as string),
            base: pinnedBase,
            diffSha256,
          },
          admittedSha256: imageSha256,
          jobId,
          sessionId: BigInt(session.signetSessionId!),
          policy,
          fetcher,
          wait: rawArgs.wait !== false,
        }),
      );
      return {
        isError: false,
        content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
        structuredContent: res,
      };
    }

    throw Error(`Unknown tool ${name}`);
  }

  return async function handleMcp(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const rawHeader = request.headers["mcp-session-id"];
    const sessionHeader = typeof rawHeader === "string" ? rawHeader.trim() : "";

    if (request.method === "DELETE") {
      if (!sessionHeader) {
        writeRpcResponse(request, response, 400, {
          error: "Missing Mcp-Session-Id header",
        });
        return;
      }
      const session = await loadMcpSession(sessionHeader);
      if (!session) {
        writeRpcResponse(request, response, 404, {
          error: "Unknown or expired MCP session",
        });
        return;
      }
      session.closed = true;
      await saveMcpSession(session);
      writeRpcResponse(
        request,
        response,
        200,
        { ok: true, closed: true },
        sessionHeader,
      );
      return;
    }

    if (request.method === "GET") {
      if (!sessionHeader) {
        writeRpcResponse(request, response, 400, {
          error: "Missing Mcp-Session-Id header",
        });
        return;
      }
      const session = await loadMcpSession(sessionHeader);
      if (!session) {
        writeRpcResponse(request, response, 404, {
          error: "Unknown or expired MCP session",
        });
        return;
      }
      response.setHeader("content-type", "text/event-stream");
      response.setHeader("mcp-session-id", session.mcpSessionId);
      response.writeHead(200);
      response.end(
        `event: ready\ndata: ${JSON.stringify({ mcpSessionId: session.mcpSessionId, offlineMode: session.offlineMode })}\n\n`,
      );
      return;
    }

    if (request.method !== "POST") {
      writeRpcResponse(request, response, 405, { error: "Method not allowed" });
      return;
    }

    let req: {
      jsonrpc?: string;
      id?: string | number | null;
      method?: string;
      params?: Record<string, unknown>;
    };
    try {
      const bodyText = await readBodyText(request);
      req = JSON.parse(bodyText);
    } catch {
      writeRpcResponse(request, response, 400, {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      });
      return;
    }

    const id = req.id ?? null;

    if (req.method === "initialize") {
      const mcpSessionId = randomBytes(16).toString("hex");
      const avail = await options.judgeService.getAvailability();
      let visitorSessionId: string | undefined;
      let signetSessionId: string | undefined;
      let purchaseDir = join(
        options.judgeService.storeDir,
        "mcp-offline",
        mcpSessionId,
      );
      let offlineMode = false;

      if (avail.liveSessionsAvailable) {
        const visitor = await options.judgeService.createVisitorSession();
        const visitorRec = await options.judgeService.readVisitorRecord(
          visitor.visitorSessionId,
        );
        visitorSessionId = visitor.visitorSessionId;
        signetSessionId = visitor.signetSessionId;
        purchaseDir = visitorRec.purchaseDir;
      } else {
        offlineMode = true;
      }

      const mcpRec: PersistedMcpSession = {
        version: 1,
        mcpSessionId,
        visitorSessionId,
        signetSessionId,
        purchaseDir,
        offlineMode,
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + sessionTtlMs).toISOString(),
        closed: false,
        cachedBuilds: {},
      };
      await saveMcpSession(mcpRec);

      writeRpcResponse(
        request,
        response,
        200,
        {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion:
              typeof req.params?.protocolVersion === "string"
                ? req.params.protocolVersion
                : "2025-03-26",
            capabilities: { tools: {} },
            serverInfo: { name: "bench402-public-mcp", version: "1.0.0" },
          },
        },
        mcpSessionId,
      );
      return;
    }

    if (!sessionHeader) {
      writeRpcResponse(request, response, 400, {
        jsonrpc: "2.0",
        id,
        error: { code: -32000, message: "Missing Mcp-Session-Id header" },
      });
      return;
    }

    const session = await loadMcpSession(sessionHeader);
    if (!session) {
      writeRpcResponse(request, response, 404, {
        jsonrpc: "2.0",
        id,
        error: { code: -32001, message: "Unknown or expired Mcp-Session-Id" },
      });
      return;
    }

    if (req.method === "notifications/initialized") {
      response.writeHead(202);
      response.end();
      return;
    }
    if (req.method === "ping") {
      writeRpcResponse(
        request,
        response,
        200,
        { jsonrpc: "2.0", id, result: {} },
        session.mcpSessionId,
      );
      return;
    }
    if (req.method === "tools/list") {
      writeRpcResponse(
        request,
        response,
        200,
        { jsonrpc: "2.0", id, result: { tools: PUBLIC_MCP_TOOLS } },
        session.mcpSessionId,
      );
      return;
    }
    if (req.method === "tools/call") {
      const toolName =
        typeof req.params?.name === "string" ? req.params.name : "";
      const args = (
        req.params?.arguments && typeof req.params.arguments === "object"
          ? req.params.arguments
          : {}
      ) as Record<string, unknown>;
      try {
        const previous =
          sessionQueues.get(session.mcpSessionId) ?? Promise.resolve();
        const task = previous
          .catch(() => {})
          .then(async () => {
            const current = await loadMcpSession(session.mcpSessionId);
            if (!current) throw Error("MCP session expired");
            return callTool(current, toolName, args);
          });
        sessionQueues.set(session.mcpSessionId, task);
        let result;
        try {
          result = await task;
        } finally {
          if (sessionQueues.get(session.mcpSessionId) === task)
            sessionQueues.delete(session.mcpSessionId);
        }
        writeRpcResponse(
          request,
          response,
          200,
          { jsonrpc: "2.0", id, result },
          session.mcpSessionId,
        );
      } catch (err) {
        const msg = sanitizeText(
          err instanceof Error ? err.message : String(err),
          secrets,
        );
        writeRpcResponse(
          request,
          response,
          200,
          {
            jsonrpc: "2.0",
            id,
            result: { isError: true, content: [{ type: "text", text: msg }] },
          },
          session.mcpSessionId,
        );
      }
      return;
    }

    writeRpcResponse(
      request,
      response,
      400,
      {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${req.method}` },
      },
      session.mcpSessionId,
    );
  };
}
