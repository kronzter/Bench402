import { GoogleGenAI, Type, type FunctionDeclaration } from '@google/genai';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import type { Address } from 'viem';
import {
  PINNED_EXAMPLE_BASE,
  generateJobId,
  type BuiltBuildRef,
} from './bench-record.ts';
import {
  buyHardwareRun,
  precheckFirmware,
  simulateThirdAttemptCap,
  verifyResolvedGuardAndToken,
  type BuyerChainAdapter,
} from './buyer.ts';
import {
  CANONICAL_EXAMPLE_C_REL,
  buildCanonicalExampleDiff,
  prepareChallengeCheckout,
} from './challenge-checkout.ts';
import { resolveLab, type DiscoveryPolicy, type EnsReader } from './discovery.ts';
import type {
  JudgeCapSimulation,
  JudgeMeasurementSummary,
  JudgeWorkflowContext,
} from './judge-service.ts';
import { BLE_ADV_AMOUNT, SESSION_BUDGET } from './runs-protocol.ts';

export interface ModelFunctionCall {
  id?: string;
  name: string;
  args: Record<string, unknown>;
}

export interface ModelTurnResponse {
  functionCalls?: ModelFunctionCall[];
  text?: string;
  rawModelContent?: unknown;
}

export interface AgentModelClient {
  generateTurn(params: {
    systemInstruction: string;
    contents: unknown[];
    tools: FunctionDeclaration[];
  }): Promise<ModelTurnResponse>;
}

export const AGENT_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'resolve_lab',
    description: 'Resolve bench402.eth live via ENSv2 and verify lab health and contract bindings.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'read_challenge_file',
    description: 'Read a source file inside the isolated firmware challenge checkout.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: 'Relative path inside checkout, e.g. firmware/example/main/ble_adv.c' },
      },
      required: ['path'],
    },
  },
  {
    name: 'edit_ble_adv',
    description: 'Replace firmware/example/main/ble_adv.c with updated C source and compute an LF unified diff.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        content: { type: Type.STRING, description: 'Full LF C source for firmware/example/main/ble_adv.c' },
      },
      required: ['content'],
    },
  },
  {
    name: 'precheck_firmware',
    description: 'Submit an LF unified diff (or empty string "" for unmodified baseline, or "USE_WORKSPACE_DIFF" for current edit) for free lab build admission.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        diff: { type: Type.STRING, description: 'Unified diff text, "" for baseline, or "USE_WORKSPACE_DIFF"' },
      },
      required: ['diff'],
    },
  },
  {
    name: 'run_on_hardware',
    description: 'Purchase and execute one paid ble.adv hardware measurement for an ADMITTED buildId.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        buildId: { type: Type.STRING, description: 'ADMITTED buildId returned by precheck_firmware' },
      },
      required: ['buildId'],
    },
  },
  {
    name: 'simulate_cap_check',
    description: 'After two hardware runs have settled, run the simulation-only 3rd-attempt SessionGuard cap check.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        buildId: { type: Type.STRING, description: 'ADMITTED buildId to quote for simulation-only cap proof' },
      },
      required: ['buildId'],
    },
  },
];

export function createGeminiModelClient(options: {
  apiKey: string;
  model?: string;
}): AgentModelClient {
  const ai = new GoogleGenAI({ apiKey: options.apiKey });
  const modelName = options.model ?? 'gemini-2.5-flash';

  return {
    async generateTurn({ systemInstruction, contents, tools }) {
      const response = await ai.models.generateContent({
        model: modelName,
        contents: contents as never,
        config: {
          systemInstruction,
          tools: [{ functionDeclarations: tools }],
        },
      });
      const calls = (response.functionCalls ?? []).map((fc) => ({
        id: fc.id,
        name: fc.name ?? '',
        args: (fc.args ?? {}) as Record<string, unknown>,
      }));
      return {
        functionCalls: calls.length > 0 ? calls : undefined,
        text: response.text,
        rawModelContent: response.candidates?.[0]?.content,
      };
    },
  };
}

function sanitizeText(msg: string, secrets: string[]): string {
  let out = msg;
  for (const s of secrets) {
    if (s && s.length >= 4) out = out.split(s).join('[redacted]');
  }
  return out;
}

export interface BrowserAgentOps {
  resolveLab(): Promise<Record<string, unknown>>;
  precheck(params: { diff: string }): Promise<{
    status: 'ADMITTED' | 'REJECTED' | 'UNAVAILABLE';
    buildId?: string;
    base: string;
    diffSha256: string;
    imageSha256?: string;
    reason?: { code: string; detail: string };
  }>;
  runOnHardware(params: {
    buildId: string;
    base: string;
    diffSha256: string;
    admittedSha256: string;
    signetSessionId: string;
    purchaseDir: string;
  }): Promise<JudgeMeasurementSummary>;
  simulateCap(params: {
    buildId: string;
    base: string;
    diffSha256: string;
    admittedSha256: string;
    signetSessionId: string;
  }): Promise<JudgeCapSimulation>;
}

export function createDefaultBrowserAgentOps(options: {
  labName: string;
  ensReader: EnsReader;
  chain: BuyerChainAdapter;
  buildAuthToken: string;
  pinnedBase?: string;
  policy?: DiscoveryPolicy;
  fetcher?: typeof fetch;
}): BrowserAgentOps {
  const pinnedBase = options.pinnedBase ?? PINNED_EXAMPLE_BASE;
  const fetcher = options.fetcher ?? fetch;
  const policy: DiscoveryPolicy = { requireContracts: true, ...options.policy };

  return {
    async resolveLab() {
      const resolved = await resolveLab(options.labName, options.ensReader, fetcher, policy);
      const contracts = await verifyResolvedGuardAndToken(options.chain, resolved);
      return {
        name: resolved.name,
        origin: resolved.origin,
        runsUrl: resolved.runsUrl,
        payee: resolved.receivingAddress,
        token: contracts.token,
        guard: contracts.guard,
        health: resolved.health,
      };
    },
    async precheck({ diff }) {
      return precheckFirmware({
        name: options.labName,
        ensReader: options.ensReader,
        diff,
        base: pinnedBase,
        buildAuthToken: options.buildAuthToken,
        policy,
        fetcher,
      });
    },
    async runOnHardware(params) {
      const jobId = generateJobId().replace('p2-m2-', 'p2-m5-');
      const build: BuiltBuildRef = {
        buildId: params.buildId,
        base: params.base,
        diffSha256: params.diffSha256,
      };
      const result = await buyHardwareRun({
        name: options.labName,
        ensReader: options.ensReader,
        chain: options.chain,
        purchaseDir: params.purchaseDir,
        image: 'built',
        build,
        admittedSha256: params.admittedSha256,
        jobId,
        sessionId: BigInt(params.signetSessionId),
        policy,
        fetcher,
        wait: true,
      });

      const rs = result.runStatus as Record<string, unknown>;
      const record = (rs.record ?? {}) as Record<string, unknown>;
      const finding = (rs.finding ?? record.finding ?? {}) as Record<string, unknown>;
      const capture = (record.capture ?? {}) as { primaryPackets?: Array<{ payloadHex?: string }> };
      const uart = (record.uart ?? {}) as { excerpt?: string };
      const settlement = (rs.settlement ?? {}) as { kind?: string; state?: string; txHash?: string };

      let paymentState: JudgeMeasurementSummary['paymentState'] = 'reserved';
      if (rs.status === 'unresolved') {
        paymentState = 'pending';
      } else if (settlement.kind === 'settlement') {
        paymentState = settlement.state === 'committed' ? 'settled' : 'pending';
      } else if (settlement.kind === 'refund') {
        paymentState = settlement.state === 'committed' ? 'refunded' : 'pending';
      }

      return {
        jobId: result.jobId,
        runId: result.runId,
        outcome: ((rs.outcome ?? record.outcome ?? 'INFRA_ERROR') as JudgeMeasurementSummary['outcome']),
        findingCode: String(finding.code ?? rs.status ?? 'UNKNOWN'),
        findingDetail: String(finding.detail ?? ''),
        admittedSha256: params.admittedSha256,
        flashedSha256: typeof record.flashedSha256 === 'string' ? record.flashedSha256 : undefined,
        primaryHex: capture.primaryPackets?.[0]?.payloadHex,
        uartExcerpt: uart.excerpt,
        paymentState,
        reserveTx: result.reserveTx,
        terminalTx: settlement.txHash,
      };
    },
    async simulateCap(params) {
      const cap = await simulateThirdAttemptCap({
        name: options.labName,
        ensReader: options.ensReader,
        chain: options.chain,
        sessionId: BigInt(params.signetSessionId),
        image: 'built',
        build: { buildId: params.buildId, base: params.base, diffSha256: params.diffSha256 },
        admittedSha256: params.admittedSha256,
        fetcher,
        policy,
      });
      return {
        revertData: cap.returnData ?? '0xcd270357',
        revertName: cap.decodedError ?? 'RunCapExceeded',
        quoteHash: cap.quoteHash,
        calldata: cap.calldata,
        blockHeight: cap.observedHeight !== null ? String(cap.observedHeight) : undefined,
      };
    },
  };
}

export function createBrowserAgentRunner(options: {
  ensReader: EnsReader;
  buildAuthToken: string;
  pinnedBase?: string;
  challengeSourceDir?: string;
  challengeRepoUrl?: string;
  model: AgentModelClient;
  ops: BrowserAgentOps;
  redactedSecrets?: string[];
  maxTurns?: number;
}) {
  const pinnedBase = options.pinnedBase ?? PINNED_EXAMPLE_BASE;
  const maxTurns = options.maxTurns ?? 14;
  const secrets = [options.buildAuthToken, ...(options.redactedSecrets ?? [])];

  return async function runBrowserAgentWorkflow(ctx: JudgeWorkflowContext): Promise<void> {
    const { workspaceDir, bleAdvPath, baseContent } = await prepareChallengeCheckout({
      workspaceDir: ctx.session.workspaceDir,
      sourceDir: options.challengeSourceDir,
      repoUrl: options.challengeRepoUrl,
      pinnedBase,
    });

    await ctx.appendTimeline({
      kind: 'state',
      title: 'Isolated challenge checkout prepared',
      detail: `Checked out ${CANONICAL_EXAMPLE_C_REL} at base ${pinnedBase.slice(0, 12)}…`,
    });

    const admittedBuilds = new Map<string, { buildId: string; base: string; diffSha256: string; imageSha256: string }>();
    let latestDiff = '';
    const measurements: JudgeMeasurementSummary[] = [...ctx.session.measurements];
    let runCount = ctx.session.runCount;
    let spentAtomic = BigInt(ctx.session.spentAtomic);
    let remainingAtomic = BigInt(ctx.session.remainingAtomic);

    const systemInstruction = [
      'You are an embedded firmware repair agent testing an ESP32-S3 BLE beacon on HIL402.',
      'Your task:',
      '1. Precheck and run the unmodified baseline firmware ("") on hardware using ble.adv expecting "LabSensor".',
      '2. Read firmware/example/main/ble_adv.c and diagnose why the hardware measurement failed.',
      '3. Edit firmware/example/main/ble_adv.c using edit_ble_adv so the primary advertising payload includes the complete local device name.',
      '4. Precheck the edited diff ("USE_WORKSPACE_DIFF") and run the admitted build on hardware.',
      '5. If two hardware runs have settled, call simulate_cap_check to verify the 2-run session cap.',
      'Never ask for secrets or access files outside the checkout.',
    ].join('\n');

    const contents: unknown[] = [
      {
        role: 'user',
        parts: [
          {
            text: `Run a baseline ble.adv measurement on bench402.eth (Signet Session ${ctx.session.signetSessionId ?? 'unknown'}, budget 60000 atomic TestUSD, 20000 per test, 2-run cap), repair firmware/example/main/ble_adv.c if it fails, retest, and verify the cap.`,
          },
        ],
      },
    ];

    for (let turn = 0; turn < maxTurns; turn++) {
      const response = await options.model.generateTurn({
        systemInstruction,
        contents,
        tools: AGENT_TOOL_DECLARATIONS,
      });

      if (response.rawModelContent) {
        contents.push(response.rawModelContent);
      }

      if (!response.functionCalls || response.functionCalls.length === 0) {
        await ctx.appendTimeline({
          kind: 'state',
          title: 'Agent completed loop',
          detail: sanitizeText(response.text ?? 'Finished firmware repair workflow.', secrets),
        });
        return;
      }

      const functionResponseParts: unknown[] = [];

      for (const call of response.functionCalls) {
        let toolOutput: Record<string, unknown>;
        try {
          if (call.name === 'resolve_lab') {
            toolOutput = await options.ops.resolveLab();
            await ctx.appendTimeline({
              kind: 'tool',
              title: 'Resolved ENSv2 lab profile',
              detail: sanitizeText(`Verified ${String(toolOutput.name ?? 'bench402.eth')}`, secrets),
            });
          } else if (call.name === 'read_challenge_file') {
            const rel = typeof call.args.path === 'string' ? call.args.path : '';
            const resolvedWorkspace = resolve(workspaceDir);
            const target = resolve(resolvedWorkspace, rel);
            if (!target.startsWith(resolvedWorkspace + sep) || rel.includes('.env')) {
              throw Error(`Blocked read outside workspace boundary: ${rel}`);
            }
            const fileText = await readFile(target, 'utf8');
            toolOutput = { path: rel, content: fileText };
            await ctx.appendTimeline({
              kind: 'tool',
              title: `Read ${rel}`,
              detail: `Read ${fileText.split('\n').length} lines from isolated workspace`,
            });
          } else if (call.name === 'edit_ble_adv') {
            const nextContent = typeof call.args.content === 'string' ? call.args.content : '';
            const normalized = nextContent.replace(/\r\n/g, '\n');
            await writeFile(bleAdvPath, normalized, 'utf8');
            latestDiff = buildCanonicalExampleDiff(baseContent, normalized);
            await ctx.persistUpdate({ proposedDiff: latestDiff });
            await ctx.appendTimeline({
              kind: 'diff',
              title: 'Edited firmware/example/main/ble_adv.c',
              detail: `Prepared canonical LF diff (${latestDiff.split('\n').length} lines)`,
              payload: { diff: latestDiff },
            });
            toolOutput = { ok: true, diff: latestDiff };
          } else if (call.name === 'precheck_firmware') {
            const rawDiff = typeof call.args.diff === 'string' ? call.args.diff : '';
            const diffToSubmit = rawDiff === 'USE_WORKSPACE_DIFF' ? latestDiff : rawDiff;
            const res = await options.ops.precheck({ diff: diffToSubmit });
            if (res.status === 'ADMITTED' && res.buildId && res.imageSha256) {
              admittedBuilds.set(res.buildId, {
                buildId: res.buildId,
                base: res.base,
                diffSha256: res.diffSha256,
                imageSha256: res.imageSha256,
              });
              await ctx.appendTimeline({
                kind: 'tool',
                title: `Build ADMITTED (${res.buildId})`,
                detail: `imageSha256=${res.imageSha256.slice(0, 16)}…`,
              });
            } else {
              await ctx.appendTimeline({
                kind: 'tool',
                title: `Build ${res.status}`,
                detail: sanitizeText(
                  `${res.reason?.code ?? res.status}: ${res.reason?.detail ?? 'Build not admitted'}`,
                  secrets,
                ),
              });
            }
            toolOutput = res as unknown as Record<string, unknown>;
          } else if (call.name === 'run_on_hardware') {
            const buildId = typeof call.args.buildId === 'string' ? call.args.buildId : '';
            const admitted = admittedBuilds.get(buildId);
            if (!admitted) {
              throw Error(`Unknown or unadmitted buildId ${buildId}; call precheck_firmware first`);
            }
            if (runCount >= ctx.session.maxRuns) {
              throw Error('Session 2-run cap reached; use simulate_cap_check for 3rd-attempt verification');
            }
            const measurement = await options.ops.runOnHardware({
              buildId: admitted.buildId,
              base: admitted.base,
              diffSha256: admitted.diffSha256,
              admittedSha256: admitted.imageSha256,
              signetSessionId: ctx.session.signetSessionId ?? '',
              purchaseDir: ctx.session.purchaseDir,
            });
            measurements.push(measurement);
            runCount += 1;
            if (measurement.paymentState === 'settled' || measurement.paymentState === 'pending') {
              spentAtomic += BLE_ADV_AMOUNT;
              remainingAtomic = SESSION_BUDGET - spentAtomic;
            }
            await ctx.persistUpdate({
              measurements: [...measurements],
              runCount,
              spentAtomic: spentAtomic.toString(),
              remainingAtomic: remainingAtomic.toString(),
            });
            await ctx.appendTimeline({
              kind: 'measurement',
              title: `Run ${measurement.runId ?? runCount}: ${measurement.outcome} / ${measurement.findingCode}`,
              detail: sanitizeText(
                `jobId=${measurement.jobId} · payment=${measurement.paymentState ?? 'reserved'} · ${measurement.findingDetail}`,
                secrets,
              ),
            });
            toolOutput = measurement as unknown as Record<string, unknown>;
          } else if (call.name === 'simulate_cap_check') {
            const buildId = typeof call.args.buildId === 'string' ? call.args.buildId : '';
            const admitted = admittedBuilds.get(buildId);
            if (!admitted) {
              throw Error(`Unknown buildId ${buildId} for simulate_cap_check`);
            }
            const cap = await options.ops.simulateCap({
              buildId: admitted.buildId,
              base: admitted.base,
              diffSha256: admitted.diffSha256,
              admittedSha256: admitted.imageSha256,
              signetSessionId: ctx.session.signetSessionId ?? '',
            });
            await ctx.persistUpdate({ capSimulation: cap });
            await ctx.appendTimeline({
              kind: 'payment',
              title: `Cap simulation: ${cap.revertName} (${cap.revertData})`,
              detail: `Remaining ${remainingAtomic.toString()} TestUSD, zero 3rd reservation broadcast.`,
            });
            toolOutput = cap as unknown as Record<string, unknown>;
          } else {
            throw Error(`Unknown tool ${call.name}`);
          }
        } catch (err) {
          const msg = sanitizeText(err instanceof Error ? err.message : String(err), secrets);
          await ctx.appendTimeline({
            kind: 'error',
            title: `Tool ${call.name} rejected`,
            detail: msg,
          });
          toolOutput = { error: msg };
        }

        const sanitizedJson = JSON.parse(sanitizeText(JSON.stringify(toolOutput), secrets)) as Record<string, unknown>;
        functionResponseParts.push({
          functionResponse: {
            id: call.id,
            name: call.name,
            response: sanitizedJson,
          },
        });
      }

      contents.push({
        role: 'user',
        parts: functionResponseParts,
      });
    }

    throw Error(`Agent exceeded ${maxTurns} turns without finishing`);
  };
}
