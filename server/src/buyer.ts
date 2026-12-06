import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { decodeErrorResult, encodeFunctionData, isAddress, keccak256, toHex, zeroAddress, type Address, type Hex } from 'viem';
import {
  PINNED_EXAMPLE_BASE,
  admitImage,
  generateJobId,
  jobIdCanonicalKey,
  validateJobId,
  type BuiltBuildRef,
  type RunImageSelection,
} from './bench-record.ts';
import { readEnsProfileRecords, resolveLab, TACHI_CHAIN_ID, type DiscoveryPolicy, type EnsReader } from './discovery.ts';
import { durableCreate } from './operations.ts';
import { hashQuote, type Quote } from './quotes.ts';
import {
  BLE_ADV_AMOUNT,
  BLE_ADV_EXPECTED_NAME,
  encodePaymentHeader,
  SESSION_BUDGET,
  TOKEN_DECIMALS,
  verify402EnvelopeAgainstQuote,
} from './runs-protocol.ts';
import {
  decodeGuardEvents,
  guardAbi,
  guardRead,
  tokenAbi,
  tokenRead,
  verifyGuardTx,
  verifyNetwork,
} from './signet.ts';
import { executeSignetWrite, type LoadedSigner, type SignetRpcClient } from './signet-tx.ts';

export interface BuyerChainAdapter {
  readonly chainId: bigint;
  readonly buyerAddress: Address;
  getChainTime(): Promise<bigint>;
  getTokenDecimals(token: Address): Promise<number>;
  getTokenBalance(token: Address, owner: Address): Promise<bigint>;
  getTokenAllowance(token: Address, owner: Address, spender: Address): Promise<bigint>;
  getGuardConfig(guard: Address): Promise<{ token: Address; lab: Address; leaseDuration: bigint }>;
  getSession(guard: Address, sessionId: bigint): Promise<{
    buyer: Address;
    available: bigint;
    expiresAt: bigint;
    runCount: number;
    liveReservations: number;
    closed: boolean;
  }>;
  getRun(guard: Address, runId: bigint): Promise<{
    sessionId: bigint;
    leaseDeadline: bigint;
    status: number;
  }>;
  approveToken(token: Address, spender: Address, amount: bigint, operationId: string): Promise<{ hash: string }>;
  openSession(guard: Address, expiresAt: bigint, operationId: string): Promise<{
    hash: string;
    sessionId: bigint;
    budget: bigint;
    expiresAt: bigint;
  }>;
  reserve(guard: Address, quote: Quote, operationId: string): Promise<{
    hash: string;
    runId: bigint;
    sessionId: bigint;
    leaseDeadline: bigint;
    quoteHash: Hex;
  }>;
  claimTimeout(guard: Address, runId: bigint, operationId: string): Promise<{ hash: string }>;
  closeSession(guard: Address, sessionId: bigint, operationId: string): Promise<{
    hash: string;
    returnedAmount: bigint;
  }>;
  simulateReserve(guard: Address, quote: Quote): Promise<{
    to: Address;
    from: Address;
    calldata: Hex;
    height?: number;
    blockTime: bigint;
    status: 0 | 1;
    returnData?: Hex;
    error?: string;
    decodedError?: string;
  }>;
}

export function createSignetBuyerChain(options: {
  client: SignetRpcClient;
  signer: LoadedSigner;
  operationsDir: string;
  pollAttempts?: number;
  pollIntervalMs?: number;
}): BuyerChainAdapter {
  const { client: c, signer, operationsDir } = options;
  const pollAttempts = options.pollAttempts ?? 90;
  const pollIntervalMs = options.pollIntervalMs ?? 1000;

  return {
    chainId: BigInt(TACHI_CHAIN_ID),
    buyerAddress: signer.sender,
    async getChainTime() {
      await verifyNetwork(c);
      const info = await c.getNodeInfo();
      if (typeof info.latest_block_time !== 'number' || info.latest_block_time <= 0) {
        throw Error('Signet latest_block_time unavailable');
      }
      return BigInt(info.latest_block_time);
    },
    async getTokenDecimals(token) {
      await verifyNetwork(c);
      return Number(await tokenRead(c, token, 'decimals'));
    },
    async getTokenBalance(token, owner) {
      await verifyNetwork(c);
      return tokenRead(c, token, 'balanceOf', owner);
    },
    async getTokenAllowance(token, owner, spender) {
      await verifyNetwork(c);
      return tokenRead(c, token, 'allowance', owner, spender);
    },
    async getGuardConfig(guard) {
      await verifyNetwork(c);
      const [token, lab, leaseDuration] = await Promise.all([
        guardRead(c, guard, 'token') as Promise<Address>,
        guardRead(c, guard, 'lab') as Promise<Address>,
        guardRead(c, guard, 'leaseDuration') as Promise<bigint>,
      ]);
      return { token, lab, leaseDuration };
    },
    async getSession(guard, sessionId) {
      await verifyNetwork(c);
      const res = await guardRead(c, guard, 'sessions', [sessionId]) as readonly [Address, bigint, bigint, number, number, boolean];
      return {
        buyer: res[0],
        available: BigInt(res[1]),
        expiresAt: BigInt(res[2]),
        runCount: Number(res[3]),
        liveReservations: Number(res[4]),
        closed: Boolean(res[5]),
      };
    },
    async getRun(guard, runId) {
      await verifyNetwork(c);
      const res = await guardRead(c, guard, 'runs', [runId]) as readonly [bigint, bigint, number];
      return {
        sessionId: BigInt(res[0]),
        leaseDeadline: BigInt(res[1]),
        status: Number(res[2]),
      };
    },
    async approveToken(token, spender, amount, operationId) {
      const data = encodeFunctionData({ abi: tokenAbi, functionName: 'approve', args: [spender, amount] });
      const proof = await executeSignetWrite({
        client: c,
        signer,
        operationsDir,
        mode: 'guard-tx',
        operationId,
        contract: token,
        data,
        metadata: { action: 'approve', spender, amount: amount.toString() },
        pollAttempts,
        pollIntervalMs,
        verifyCommitted: async ({ hash }) => verifyGuardTx(c, { hash, contract: token, sender: signer.sender }),
      });
      return { hash: proof.hash };
    },
    async openSession(guard, expiresAt, operationId) {
      const data = encodeFunctionData({ abi: guardAbi, functionName: 'openSession', args: [expiresAt] });
      const res = await executeSignetWrite({
        client: c,
        signer,
        operationsDir,
        mode: 'guard-tx',
        operationId,
        contract: guard,
        data,
        metadata: { action: 'openSession', expiresAt: expiresAt.toString() },
        pollAttempts,
        pollIntervalMs,
        verifyCommitted: async ({ hash }) => {
          const verified = await verifyGuardTx(c, { hash, contract: guard, sender: signer.sender });
          const ev = decodeGuardEvents(verified.receipt, guard).find(e => e.eventName === 'SessionOpened');
          if (!ev) throw Error('Missing SessionOpened event');
          const args = ev.args as { sessionId?: bigint; budget?: bigint; expiresAt?: bigint };
          return {
            hash,
            state: verified.state,
            receipt: verified.receipt,
            sessionId: String(args.sessionId!),
            budget: String(args.budget!),
            expiresAt: String(args.expiresAt!),
            explorer: verified.explorer,
          };
        },
      });
      return {
        hash: res.hash,
        sessionId: BigInt(res.sessionId),
        budget: BigInt(res.budget),
        expiresAt: BigInt(res.expiresAt),
      };
    },
    async reserve(guard, quote, operationId) {
      const data = encodeFunctionData({ abi: guardAbi, functionName: 'reserve', args: [quote] });
      const res = await executeSignetWrite({
        client: c,
        signer,
        operationsDir,
        mode: 'guard-tx',
        operationId,
        contract: guard,
        data,
        metadata: { action: 'reserve', sessionId: quote.sessionId.toString(), quoteId: quote.quoteId },
        pollAttempts,
        pollIntervalMs,
        verifyCommitted: async ({ hash }) => {
          const verified = await verifyGuardTx(c, { hash, contract: guard, sender: signer.sender });
          const ev = decodeGuardEvents(verified.receipt, guard).find(e => e.eventName === 'RunReserved');
          if (!ev) throw Error('Missing RunReserved event');
          const args = ev.args as {
            runId?: bigint;
            sessionId?: bigint;
            leaseDeadline?: bigint;
            quoteHash?: Hex;
          };
          return {
            hash,
            state: verified.state,
            receipt: verified.receipt,
            runId: String(args.runId!),
            sessionId: String(args.sessionId!),
            leaseDeadline: String(args.leaseDeadline!),
            quoteHash: args.quoteHash!,
            explorer: verified.explorer,
          };
        },
      });
      return {
        hash: res.hash,
        runId: BigInt(res.runId),
        sessionId: BigInt(res.sessionId),
        leaseDeadline: BigInt(res.leaseDeadline),
        quoteHash: res.quoteHash,
      };
    },
    async claimTimeout(guard, runId, operationId) {
      const data = encodeFunctionData({ abi: guardAbi, functionName: 'claimTimeout', args: [runId] });
      const res = await executeSignetWrite({
        client: c,
        signer,
        operationsDir,
        mode: 'guard-tx',
        operationId,
        contract: guard,
        data,
        metadata: { action: 'claimTimeout', runId: runId.toString() },
        pollAttempts,
        pollIntervalMs,
        verifyCommitted: async ({ hash }) => {
          const verified = await verifyGuardTx(c, { hash, contract: guard, sender: signer.sender });
          const ev = decodeGuardEvents(verified.receipt, guard).find(e => e.eventName === 'RunTimedOut');
          if (!ev) throw Error('Missing RunTimedOut event');
          return verified;
        },
      });
      return { hash: res.hash };
    },
    async closeSession(guard, sessionId, operationId) {
      const data = encodeFunctionData({ abi: guardAbi, functionName: 'closeSession', args: [sessionId] });
      const res = await executeSignetWrite({
        client: c,
        signer,
        operationsDir,
        mode: 'guard-tx',
        operationId,
        contract: guard,
        data,
        metadata: { action: 'closeSession', sessionId: sessionId.toString() },
        pollAttempts,
        pollIntervalMs,
        verifyCommitted: async ({ hash }) => {
          const verified = await verifyGuardTx(c, { hash, contract: guard, sender: signer.sender });
          const ev = decodeGuardEvents(verified.receipt, guard).find(e => e.eventName === 'SessionClosedEvent');
          if (!ev) throw Error('Missing SessionClosedEvent');
          const args = ev.args as { returnedAmount?: bigint };
          return {
            hash,
            state: verified.state,
            receipt: verified.receipt,
            returnedAmount: String(args.returnedAmount ?? 0n),
            explorer: verified.explorer,
          };
        },
      });
      return { hash: res.hash, returnedAmount: BigInt(res.returnedAmount) };
    },
    async simulateReserve(guard, quote) {
      await verifyNetwork(c);
      const info = await c.getNodeInfo();
      const calldata = encodeFunctionData({ abi: guardAbi, functionName: 'reserve', args: [quote] });
      const res = await c.evmCall({ from: signer.sender, to: guard, data: calldata });
      let decodedError: string | undefined;
      if (res.status === 0 && res.return_data && res.return_data !== '0x') {
        try {
          const decoded = decodeErrorResult({ abi: guardAbi, data: res.return_data as Hex });
          decodedError = decoded.errorName;
        } catch {
          // leave decodedError undefined for non-guard errors
        }
      }
      return {
        to: guard,
        from: signer.sender,
        calldata,
        height: info.latest_block_height,
        blockTime: BigInt(info.latest_block_time ?? 0),
        status: res.status,
        returnData: res.return_data as Hex | undefined,
        error: res.error,
        decodedError,
      };
    },
  };
}

interface PersistedPurchaseIntent {
  version: 1;
  purchaseId: string;
  jobId: string;
  sessionId: string;
  reserveOperationId: string;
  runsUrl: string;
  guard: Address;
  token: Address;
  payee: Address;
  buyer: Address;
  image: RunImageSelection;
  build?: BuiltBuildRef;
  admittedSha256: string;
  quoteHash: Hex;
  quote: {
    quoteId: Hex;
    sessionId: string;
    buyer: Address;
    jobId: Hex;
    firmwareHash: Hex;
    recipeId: number;
    paramsHash: Hex;
    amount: string;
    expiresAt: string;
    payee: Address;
  };
  createdAt: string;
}

interface PersistedPurchaseReservation {
  version: 1;
  purchaseId: string;
  jobId: string;
  sessionId: string;
  runId: string;
  reserveTx: string;
  quoteHash: Hex;
  leaseDeadline: string;
  reservedAt: string;
}

async function readJsonOrNull<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

export async function verifyResolvedGuardAndToken(
  chain: BuyerChainAdapter,
  resolved: Pick<Awaited<ReturnType<typeof readEnsProfileRecords>>, 'profile' | 'receivingAddress' | 'chainId'>,
) {
  const token = resolved.profile.token;
  const guard = resolved.profile.guard;
  const payee = resolved.receivingAddress as Address;
  if (!token || !guard || !isAddress(token) || !isAddress(guard) || !isAddress(payee) || payee === zeroAddress) {
    throw Error('Resolved lab profile missing valid token, guard, or payee address');
  }
  if (chain.chainId !== BigInt(resolved.chainId)) {
    throw Error(`Chain ID mismatch: buyer=${chain.chainId.toString()} resolved=${resolved.chainId}`);
  }
  const [decimals, guardConfig] = await Promise.all([
    chain.getTokenDecimals(token),
    chain.getGuardConfig(guard),
  ]);
  if (decimals !== TOKEN_DECIMALS) {
    throw Error(`Token decimals ${decimals} does not match expected ${TOKEN_DECIMALS}`);
  }
  if (guardConfig.token.toLowerCase() !== token.toLowerCase()) {
    throw Error(`Guard token() ${guardConfig.token} does not match resolved token ${token}`);
  }
  if (guardConfig.lab.toLowerCase() !== payee.toLowerCase()) {
    throw Error(`Guard lab() ${guardConfig.lab} does not match ENS payee ${payee}`);
  }
  return { token, guard, payee, leaseDuration: guardConfig.leaseDuration };
}

export async function openBoundedBuyerSession(options: {
  chain: BuyerChainAdapter;
  token: Address;
  guard: Address;
  sessionTtlSeconds?: number;
  operationId?: string;
  expiresAt?: bigint;
}) {
  const { chain, token, guard } = options;
  const ttl = BigInt(options.sessionTtlSeconds ?? 3600);
  const [balance, allowance, chainTime] = await Promise.all([
    chain.getTokenBalance(token, chain.buyerAddress),
    chain.getTokenAllowance(token, chain.buyerAddress, guard),
    chain.getChainTime(),
  ]);
  if (balance < SESSION_BUDGET) {
    throw Error(`Insufficient TestUSD balance ${balance.toString()} for bounded ${SESSION_BUDGET.toString()} session`);
  }
  if (allowance < SESSION_BUDGET) {
    await chain.approveToken(token, guard, SESSION_BUDGET, options.operationId ? `${options.operationId}-approve` : `approve-${randomUUID()}`);
  }
  const opened = await chain.openSession(guard, options.expiresAt ?? chainTime + ttl, options.operationId ?? `open-${randomUUID()}`);
  return opened;
}

export const RUN_CAP_EXCEEDED_SELECTOR = keccak256(toHex('RunCapExceeded()')).slice(0, 10) as Hex;

export async function precheckFirmware(options: {
  name: string;
  ensReader: EnsReader;
  diff: string;
  base?: string;
  buildAuthToken: string;
  policy?: DiscoveryPolicy;
  fetcher?: typeof fetch;
  retryUnavailableAttempts?: number;
  retryDelayMs?: number;
}): Promise<{
  status: 'ADMITTED' | 'REJECTED' | 'UNAVAILABLE';
  buildId?: string;
  base: string;
  diffSha256: string;
  imageSha256?: string;
  reason?: { code: string; detail: string };
  buildsUrl: string;
}> {
  if (!options.buildAuthToken) {
    throw Error('Missing build auth token (BENCH402_BUILD_AUTH_TOKEN) for authenticated precheck');
  }
  const base = (options.base ?? PINNED_EXAMPLE_BASE).toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(base)) {
    throw Error('base must be a 40-character lowercase commit hash');
  }
  const expectedDiffSha256 = createHash('sha256').update(Buffer.from(options.diff, 'utf8')).digest('hex');
  const fetcher = options.fetcher ?? fetch;
  const resolved = await resolveLab(options.name, options.ensReader, fetcher, {
    requireContracts: true,
    ...options.policy,
  });
  const buildsUrl = new URL('/builds', resolved.origin).toString();
  const maxRetries = options.retryUnavailableAttempts ?? 2;
  const delayMs = options.retryDelayMs ?? 1500;

  let lastUnavailable: {
    status: 'UNAVAILABLE';
    buildId?: string;
    base: string;
    diffSha256: string;
    reason?: { code: string; detail: string };
    buildsUrl: string;
  } | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetcher(buildsUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${options.buildAuthToken}`,
      },
      body: JSON.stringify({ base, diff: options.diff }),
      redirect: 'error',
    });
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (res.status === 200 && body?.status === 'ADMITTED') {
      if (
        typeof body.imageSha256 !== 'string' ||
        !/^[0-9a-f]{64}$/.test(body.imageSha256) ||
        typeof body.buildId !== 'string' ||
        body.base !== base ||
        body.diffSha256 !== expectedDiffSha256
      ) {
        throw Error('Malformed or mismatched ADMITTED response from /builds (base, diffSha256, or imageSha256)');
      }
      return {
        status: 'ADMITTED',
        buildId: body.buildId,
        base: body.base,
        diffSha256: body.diffSha256,
        imageSha256: body.imageSha256,
        buildsUrl,
      };
    }
    if (res.status === 422 && body?.status === 'REJECTED') {
      if ((body.base !== undefined && body.base !== base) || (body.diffSha256 !== undefined && body.diffSha256 !== expectedDiffSha256)) {
        throw Error('Mismatched base or diffSha256 in REJECTED response from /builds');
      }
      return {
        status: 'REJECTED',
        buildId: typeof body.buildId === 'string' ? body.buildId : undefined,
        base,
        diffSha256: expectedDiffSha256,
        reason: body.reason as { code: string; detail: string } | undefined,
        buildsUrl,
      };
    }
    if (res.status === 503 && body?.status === 'UNAVAILABLE') {
      if ((body.base !== undefined && body.base !== base) || (body.diffSha256 !== undefined && body.diffSha256 !== expectedDiffSha256)) {
        throw Error('Mismatched base or diffSha256 in UNAVAILABLE response from /builds');
      }
      lastUnavailable = {
        status: 'UNAVAILABLE',
        buildId: typeof body.buildId === 'string' ? body.buildId : undefined,
        base,
        diffSha256: expectedDiffSha256,
        reason: body.reason as { code: string; detail: string } | undefined,
        buildsUrl,
      };
      if (attempt < maxRetries) {
        await new Promise(r => setTimeout(r, delayMs));
        continue;
      }
      return lastUnavailable;
    }
    throw Error(`Unexpected /builds response (${res.status}): ${JSON.stringify(body)}`);
  }

  return lastUnavailable!;
}

export async function buyHardwareRun(options: {
  name: string;
  ensReader: EnsReader;
  chain: BuyerChainAdapter;
  purchaseDir: string;
  image: RunImageSelection;
  build?: BuiltBuildRef;
  jobId?: string;
  sessionId?: bigint;
  admittedSha256?: string;
  fetcher?: typeof fetch;
  policy?: DiscoveryPolicy;
  wait?: boolean;
  pollIntervalMs?: number;
  maxPollAttempts?: number;
}) {
  const fetcher = options.fetcher ?? fetch;
  const purchaseDir = resolve(options.purchaseDir);
  await mkdir(purchaseDir, { recursive: true, mode: 0o700 });

  const resolved = await resolveLab(options.name, options.ensReader, fetcher, {
    requireContracts: true,
    ...options.policy,
  });
  const { token, guard, payee } = await verifyResolvedGuardAndToken(options.chain, resolved);

  let admittedSha256 = options.admittedSha256;
  if (options.image === 'built') {
    if (!options.build || !admittedSha256 || !/^[0-9a-f]{64}$/.test(admittedSha256)) {
      throw Error('Built hardware run requires build metadata and 64-hex admittedSha256');
    }
  } else if (!admittedSha256) {
    const admitted = await admitImage(options.image, 'hardware');
    admittedSha256 = admitted.admittedSha256;
  }

  const jobIdRaw = options.jobId ?? generateJobId().replace('p2-m2-', options.image === 'built' ? 'p2-m4-' : 'p2-m3-');
  const jobId = validateJobId(jobIdRaw);
  if (jobId !== jobId.toLowerCase()) {
    throw Error('Buyer jobId must be lowercase');
  }
  const key = jobIdCanonicalKey(jobId);
  const purchasePath = join(purchaseDir, `${key}.purchase.json`);
  const reservedPath = join(purchaseDir, `${key}.reserved.json`);

  let existingPurchase = await readJsonOrNull<PersistedPurchaseIntent>(purchasePath);
  let existingReserved = await readJsonOrNull<PersistedPurchaseReservation>(reservedPath);

  if (!existingPurchase && !existingReserved && !resolved.health.hardwareDispatchAvailable) {
    throw Error('Bench health reports hardwareDispatchAvailable=false; refusing to open session or reserve');
  }
  if (existingPurchase) {
    if (
      existingPurchase.image !== options.image ||
      existingPurchase.admittedSha256 !== admittedSha256 ||
      existingPurchase.build?.buildId !== options.build?.buildId ||
      existingPurchase.build?.base !== options.build?.base ||
      existingPurchase.build?.diffSha256 !== options.build?.diffSha256
    ) {
      throw Error(`Persisted purchase for ${jobId} disagrees with requested image, build, or SHA-256`);
    }
    if (options.sessionId !== undefined && existingPurchase.sessionId !== options.sessionId.toString()) {
      throw Error(`Persisted purchase for ${jobId} is bound to session ${existingPurchase.sessionId}, not ${options.sessionId.toString()}`);
    }
  }
  if (existingReserved && options.sessionId !== undefined && existingReserved.sessionId !== options.sessionId.toString()) {
    throw Error(`Persisted reservation for ${jobId} is bound to session ${existingReserved.sessionId}, not ${options.sessionId.toString()}`);
  }

  let sessionId = options.sessionId;
  if (!existingReserved) {
    if (sessionId === undefined && existingPurchase) {
      sessionId = BigInt(existingPurchase.sessionId);
    }
    if (sessionId === undefined) {
      const opened = await openBoundedBuyerSession({ chain: options.chain, token, guard });
      sessionId = opened.sessionId;
    } else {
      const s = await options.chain.getSession(guard, sessionId);
      if (s.buyer.toLowerCase() !== options.chain.buyerAddress.toLowerCase()) {
        throw Error(`Session ${sessionId.toString()} does not belong to buyer ${options.chain.buyerAddress}`);
      }
      if (!existingPurchase && (s.closed || s.available < BLE_ADV_AMOUNT || s.runCount >= 2)) {
        throw Error(`Session ${sessionId.toString()} cannot fund another ${BLE_ADV_AMOUNT.toString()} run`);
      }
    }
  } else {
    sessionId = BigInt(existingReserved.sessionId);
  }

  if (!existingPurchase) {
    const quoteResp = await fetcher(resolved.runsUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        buyer: options.chain.buyerAddress,
        sessionId: sessionId.toString(),
        image: options.image,
        ...(options.build
          ? {
              buildId: options.build.buildId,
              base: options.build.base,
              diffSha256: options.build.diffSha256,
            }
          : {}),
        expectedName: BLE_ADV_EXPECTED_NAME,
        jobId,
        firmwareSha256: admittedSha256,
      }),
    });
    if (quoteResp.status !== 402) {
      const txt = await quoteResp.text();
      throw Error(`Expected HTTP 402 quote from ${resolved.runsUrl}, got ${quoteResp.status}: ${txt}`);
    }
    const envelope = await quoteResp.json();
    const chainTime = await options.chain.getChainTime();
    const verifiedQuote = verify402EnvelopeAgainstQuote(envelope, {
      expectedResource: resolved.runsUrl,
      expectedPayee: payee,
      expectedToken: token,
      expectedGuard: guard,
      expectedChainId: options.chain.chainId,
      expectedBuyer: options.chain.buyerAddress,
      expectedSessionId: sessionId,
      expectedJobId: jobId,
      expectedFirmwareSha256: admittedSha256,
      expectedName: BLE_ADV_EXPECTED_NAME,
      currentChainTime: chainTime,
    });

    existingPurchase = {
      version: 1,
      purchaseId: randomUUID(),
      jobId,
      sessionId: sessionId.toString(),
      reserveOperationId: randomUUID(),
      runsUrl: resolved.runsUrl,
      guard,
      token,
      payee,
      buyer: options.chain.buyerAddress,
      image: options.image,
      ...(options.build ? { build: options.build } : {}),
      admittedSha256,
      quoteHash: verifiedQuote.quoteHash,
      quote: {
        quoteId: verifiedQuote.quote.quoteId,
        sessionId: verifiedQuote.quote.sessionId.toString(),
        buyer: verifiedQuote.quote.buyer,
        jobId: verifiedQuote.quote.jobId,
        firmwareHash: verifiedQuote.quote.firmwareHash,
        recipeId: verifiedQuote.quote.recipeId,
        paramsHash: verifiedQuote.quote.paramsHash,
        amount: verifiedQuote.quote.amount.toString(),
        expiresAt: verifiedQuote.quote.expiresAt.toString(),
        payee: verifiedQuote.quote.payee,
      },
      createdAt: new Date().toISOString(),
    };
    await durableCreate(purchasePath, existingPurchase);
  }

  if (!existingReserved) {
    const quote: Quote = {
      quoteId: existingPurchase.quote.quoteId,
      sessionId: BigInt(existingPurchase.quote.sessionId),
      buyer: existingPurchase.quote.buyer,
      jobId: existingPurchase.quote.jobId,
      firmwareHash: existingPurchase.quote.firmwareHash,
      recipeId: existingPurchase.quote.recipeId,
      paramsHash: existingPurchase.quote.paramsHash,
      amount: BigInt(existingPurchase.quote.amount),
      expiresAt: BigInt(existingPurchase.quote.expiresAt),
      payee: existingPurchase.quote.payee,
    };
    const expectedHash = hashQuote(options.chain.chainId, guard, quote);
    if (expectedHash.toLowerCase() !== existingPurchase.quoteHash.toLowerCase()) {
      throw Error('Persisted purchase quoteHash mismatch');
    }
    const reserved = await options.chain.reserve(guard, quote, existingPurchase.reserveOperationId);
    if (reserved.quoteHash.toLowerCase() !== existingPurchase.quoteHash.toLowerCase()) {
      throw Error('On-chain RunReserved quoteHash mismatch');
    }
    existingReserved = {
      version: 1,
      purchaseId: existingPurchase.purchaseId,
      jobId,
      sessionId: reserved.sessionId.toString(),
      runId: reserved.runId.toString(),
      reserveTx: reserved.hash,
      quoteHash: reserved.quoteHash,
      leaseDeadline: reserved.leaseDeadline.toString(),
      reservedAt: new Date().toISOString(),
    };
    await durableCreate(reservedPath, existingReserved);
  }

  const xPayment = encodePaymentHeader({
    reserveTx: existingReserved.reserveTx,
    runId: existingReserved.runId,
    sessionId: existingReserved.sessionId,
    quoteHash: existingReserved.quoteHash,
    jobId,
  });

  const paidResp = await fetcher(existingPurchase.runsUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-payment': xPayment,
    },
    body: JSON.stringify({ jobId }),
  });
  if (!paidResp.ok) {
    const txt = await paidResp.text();
    throw Error(`Paid retry failed (${paidResp.status}): ${txt}`);
  }
  let runStatus = (await paidResp.json()) as Record<string, unknown>;

  if (options.wait !== false && runStatus.status !== 'completed') {
    const statusUrl = `${existingPurchase.runsUrl}/${encodeURIComponent(jobId)}`;
    const maxAttempts = options.maxPollAttempts ?? 120;
    const pollMs = options.pollIntervalMs ?? 2000;
    for (let i = 0; i < maxAttempts; i++) {
      await new Promise(r => setTimeout(r, pollMs));
      const pollResp = await fetcher(statusUrl);
      if (pollResp.ok) {
        runStatus = (await pollResp.json()) as Record<string, unknown>;
        if (runStatus.status === 'completed' || runStatus.status === 'unresolved') {
          break;
        }
      }
    }
  }

  return {
    purchaseId: existingPurchase.purchaseId,
    jobId,
    sessionId: existingReserved.sessionId,
    runId: existingReserved.runId,
    reserveTx: existingReserved.reserveTx,
    quoteHash: existingReserved.quoteHash,
    leaseDeadline: existingReserved.leaseDeadline,
    runsUrl: existingPurchase.runsUrl,
    runStatus,
  };
}

export async function buyerStatus(options: {
  name: string;
  ensReader: EnsReader;
  chain: BuyerChainAdapter;
  jobId?: string;
  sessionId?: bigint;
  runId?: bigint;
  fetcher?: typeof fetch;
}) {
  const fetcher = options.fetcher ?? fetch;
  const resolved = await resolveLab(options.name, options.ensReader, fetcher, { requireContracts: true });
  const { token, guard } = await verifyResolvedGuardAndToken(options.chain, resolved);
  const [balance, chainTime, session, run, remote] = await Promise.all([
    options.chain.getTokenBalance(token, options.chain.buyerAddress),
    options.chain.getChainTime(),
    options.sessionId !== undefined ? options.chain.getSession(guard, options.sessionId) : Promise.resolve(null),
    options.runId !== undefined ? options.chain.getRun(guard, options.runId) : Promise.resolve(null),
    options.jobId
      ? fetcher(`${resolved.runsUrl}/${encodeURIComponent(options.jobId)}`).then(async r => (r.ok ? r.json() : { httpStatus: r.status }))
      : Promise.resolve(null),
  ]);
  return {
    name: resolved.name,
    runsUrl: resolved.runsUrl,
    buyer: options.chain.buyerAddress,
    balance: balance.toString(),
    chainTime: chainTime.toString(),
    ...(session
      ? {
          session: {
            buyer: session.buyer,
            available: session.available.toString(),
            expiresAt: session.expiresAt.toString(),
            runCount: session.runCount,
            liveReservations: session.liveReservations,
            closed: session.closed,
          },
        }
      : {}),
    ...(run
      ? {
          run: {
            sessionId: run.sessionId.toString(),
            leaseDeadline: run.leaseDeadline.toString(),
            status: run.status,
          },
        }
      : {}),
    ...(remote ? { remote } : {}),
  };
}

export async function buyerClaimTimeout(options: {
  name: string;
  ensReader: EnsReader;
  chain: BuyerChainAdapter;
  runId: bigint;
  operationId?: string;
  fetcher?: typeof fetch;
}) {
  const resolved = await readEnsProfileRecords(options.name, options.ensReader, { requireContracts: true });
  const { guard } = await verifyResolvedGuardAndToken(options.chain, resolved);
  const run = await options.chain.getRun(guard, options.runId);
  const chainTime = await options.chain.getChainTime();
  if (run.status !== 1) {
    throw Error(`Run ${options.runId.toString()} is not reserved (status=${run.status})`);
  }
  if (chainTime < run.leaseDeadline) {
    throw Error(`Lease not expired yet: chainTime=${chainTime.toString()} < leaseDeadline=${run.leaseDeadline.toString()}`);
  }
  const res = await options.chain.claimTimeout(guard, options.runId, options.operationId ?? `timeout-${randomUUID()}`);
  const after = await options.chain.getRun(guard, options.runId);
  return { ...res, runId: options.runId.toString(), finalStatus: after.status };
}

export async function buyerCloseSession(options: {
  name: string;
  ensReader: EnsReader;
  chain: BuyerChainAdapter;
  sessionId: bigint;
  operationId?: string;
  fetcher?: typeof fetch;
}) {
  const resolved = await readEnsProfileRecords(options.name, options.ensReader, { requireContracts: true });
  const { guard } = await verifyResolvedGuardAndToken(options.chain, resolved);
  const session = await options.chain.getSession(guard, options.sessionId);
  if (session.closed) {
    throw Error(`Session ${options.sessionId.toString()} is already closed`);
  }
  if (session.liveReservations > 0) {
    throw Error(`Session ${options.sessionId.toString()} still has ${session.liveReservations} live reservation(s)`);
  }
  const res = await options.chain.closeSession(guard, options.sessionId, options.operationId ?? `close-${randomUUID()}`);
  return { hash: res.hash, sessionId: options.sessionId.toString(), returnedAmount: res.returnedAmount.toString() };
}

export async function simulateThirdAttemptCap(options: {
  name: string;
  ensReader: EnsReader;
  chain: BuyerChainAdapter;
  sessionId: bigint;
  image: RunImageSelection;
  build?: BuiltBuildRef;
  admittedSha256?: string;
  jobId?: string;
  fetcher?: typeof fetch;
  policy?: DiscoveryPolicy;
}) {
  const fetcher = options.fetcher ?? fetch;
  const resolved = await resolveLab(options.name, options.ensReader, fetcher, {
    requireContracts: true,
    ...options.policy,
  });
  const { token, guard, payee } = await verifyResolvedGuardAndToken(options.chain, resolved);

  let admittedSha256 = options.admittedSha256;
  if (options.image === 'built') {
    if (!options.build || !admittedSha256 || !/^[0-9a-f]{64}$/.test(admittedSha256)) {
      throw Error('Built cap simulation requires build metadata and 64-hex admittedSha256');
    }
  } else if (!admittedSha256) {
    const admitted = await admitImage(options.image, 'hardware');
    admittedSha256 = admitted.admittedSha256;
  }

  const jobId = validateJobId(options.jobId ?? generateJobId().replace('p2-m2-', 'p2-m4-cap-'));
  if (jobId !== jobId.toLowerCase()) {
    throw Error('Cap simulation jobId must be lowercase');
  }

  const [session, chainTime] = await Promise.all([
    options.chain.getSession(guard, options.sessionId),
    options.chain.getChainTime(),
  ]);
  if (session.buyer.toLowerCase() !== options.chain.buyerAddress.toLowerCase()) {
    throw Error(`Session ${options.sessionId.toString()} does not belong to buyer ${options.chain.buyerAddress}`);
  }
  if (session.closed || chainTime >= session.expiresAt) {
    throw Error(`Session ${options.sessionId.toString()} must be open and unexpired for cap simulation`);
  }
  if (session.runCount < 2 || session.available < BLE_ADV_AMOUNT) {
    throw Error(
      `Session ${options.sessionId.toString()} requires runCount>=2 and available>=20000 (got runCount=${session.runCount}, available=${session.available.toString()})`,
    );
  }

  const quoteResp = await fetcher(resolved.runsUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      buyer: options.chain.buyerAddress,
      sessionId: options.sessionId.toString(),
      image: options.image,
      ...(options.build
        ? {
            buildId: options.build.buildId,
            base: options.build.base,
            diffSha256: options.build.diffSha256,
          }
        : {}),
      expectedName: BLE_ADV_EXPECTED_NAME,
      jobId,
      firmwareSha256: admittedSha256,
      simulationOnly: true,
    }),
  });
  if (quoteResp.status !== 402) {
    const txt = await quoteResp.text();
    throw Error(`Expected simulation-only HTTP 402 quote, got ${quoteResp.status}: ${txt}`);
  }
  const envelope = await quoteResp.json();
  const quoteChainTime = await options.chain.getChainTime();
  const verifiedQuote = verify402EnvelopeAgainstQuote(envelope, {
    expectedResource: resolved.runsUrl,
    expectedPayee: payee,
    expectedToken: token,
    expectedGuard: guard,
    expectedChainId: options.chain.chainId,
    expectedBuyer: options.chain.buyerAddress,
    expectedSessionId: options.sessionId,
    expectedJobId: jobId,
    expectedFirmwareSha256: admittedSha256,
    expectedName: BLE_ADV_EXPECTED_NAME,
    currentChainTime: quoteChainTime,
  });

  const sim = await options.chain.simulateReserve(guard, verifiedQuote.quote);
  if (
    sim.status !== 0 ||
    sim.returnData?.toLowerCase() !== RUN_CAP_EXCEEDED_SELECTOR.toLowerCase() ||
    sim.decodedError !== 'RunCapExceeded'
  ) {
    throw Error(
      `Expected exact RunCapExceeded() revert (${RUN_CAP_EXCEEDED_SELECTOR}), got status=${sim.status}, returnData=${sim.returnData ?? 'none'}, decoded=${sim.decodedError ?? 'none'}`,
    );
  }

  return {
    name: resolved.name,
    runsUrl: resolved.runsUrl,
    guard,
    sessionId: options.sessionId.toString(),
    sessionAvailable: session.available.toString(),
    sessionRunCount: session.runCount,
    jobId,
    quoteId: verifiedQuote.quote.quoteId,
    quoteHash: verifiedQuote.quoteHash,
    quoteExpiresAt: verifiedQuote.quote.expiresAt.toString(),
    firmwareSha256: admittedSha256,
    from: sim.from,
    to: sim.to,
    calldata: sim.calldata,
    observedHeight: sim.height ?? null,
    observedBlockTime: sim.blockTime.toString(),
    status: sim.status,
    returnData: sim.returnData,
    decodedError: sim.decodedError,
    broadcasted: false,
  };
}
