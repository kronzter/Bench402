import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createPublicClient, createWalletClient, http, keccak256, toHex, BaseError, ContractFunctionRevertedError, type Abi, type Address, type Hex } from 'viem';
import { foundry } from 'viem/chains';
import { hashQuote, type Quote } from './quotes.ts';
const url = 'http://127.0.0.1:18546';
const proc = spawn('anvil', ['--host', '127.0.0.1', '--port', '18546', '--chain-id', '31337', '--hardfork', 'cancun', '--silent'], { stdio: ['ignore', 'ignore', 'pipe'] });
let startupError = '';
proc.stderr.on('data', chunk => { startupError += String(chunk); });
const c = createPublicClient({ chain: foundry, transport: http(url, { retryCount: 0 }) });
try {
  for (let i = 0; ; i++) {
    if (proc.exitCode !== null || i === 50) throw Error(`Anvil failed to start: ${startupError}`);
    try { await c.getChainId(); break; } catch { await new Promise(r => setTimeout(r, 100)); }
  }
  const wallet = createWalletClient({ chain: foundry, transport: http(url) });
  const [lab, buyer] = await wallet.getAddresses();
  assert.equal(await c.getChainId(), 31337);
  const load = async (name: string) => JSON.parse(await readFile(new URL(`../../contracts/artifacts/${name}.json`, import.meta.url), 'utf8')) as { abi: Abi; bytecode: Hex };
  const token = await load('TestUSD'), guard = await load('SessionGuard');
  async function deploy(artifact: typeof token, args: unknown[]) {
    const hash = await wallet.deployContract({ account: lab, ...artifact, args });
    const receipt = await c.waitForTransactionReceipt({ hash }); assert.equal(receipt.status, 'success'); return receipt.contractAddress!;
  }
  const tokenAddress = await deploy(token, [lab]);
  const guardAddress = await deploy(guard, [tokenAddress, lab, 120n]);
  async function send(address: Address, abi: Abi, account: Address, functionName: string, args: unknown[] = []) {
    const { request } = await c.simulateContract({ address, abi, account, functionName, args });
    const hash = await wallet.writeContract(request);
    const receipt = await c.waitForTransactionReceipt({ hash }); assert.equal(receipt.status, 'success'); return receipt;
  }
  const read = (address: Address, abi: Abi, functionName: string, args: unknown[] = []) => c.readContract({ address, abi, functionName, args });
  const balance = (owner: Address) => read(tokenAddress, token.abi, 'balanceOf', [owner]) as Promise<bigint>;
  let sequence = 0;
  const digest = (s: string) => keccak256(toHex(s));
  async function openSession() {
    await send(tokenAddress, token.abi, lab, 'mint', [buyer, 60000n]);
    await send(tokenAddress, token.abi, buyer, 'approve', [guardAddress, 60000n]);
    const id = await read(guardAddress, guard.abi, 'nextSessionId') as bigint;
    const now = (await c.getBlock()).timestamp;
    await send(guardAddress, guard.abi, buyer, 'openSession', [now + 3600n]); return id;
  }
  async function quote(sessionId: bigint): Promise<Quote> {
    sequence++;
    return { quoteId: digest(`quote-${sequence}`), sessionId, buyer, jobId: digest(`job-${sequence}`), firmwareHash: digest('approved-image'), recipeId: 1, paramsHash: digest('LabSensor:5000'), amount: 20000n, expiresAt: (await c.getBlock()).timestamp + 600n, payee: lab };
  }
  async function reserve(q: Quote) {
    const id = await read(guardAddress, guard.abi, 'nextRunId') as bigint;
    assert.equal(await read(guardAddress, guard.abi, 'hashQuote', [q]), hashQuote(31337n, guardAddress, q));
    await send(guardAddress, guard.abi, buyer, 'reserve', [q]); return id;
  }
  const session = await openSession();
  const before = await balance(lab);
  for (const outcome of [2, 1]) { const run = await reserve(await quote(session)); await send(guardAddress, guard.abi, lab, 'settle', [run, outcome, digest('measurement')]); }
  assert.equal(await balance(lab) - before, 40000n);
  const state = await read(guardAddress, guard.abi, 'sessions', [session]) as readonly unknown[];
  assert.equal(state[1], 20000n);
  const third = await quote(session);
  await assert.rejects(c.simulateContract({ address: guardAddress, abi: guard.abi, account: buyer, functionName: 'reserve', args: [third] }), error => {
    const cause = error instanceof BaseError ? error.walk(e => e instanceof ContractFunctionRevertedError) : undefined;
    assert.ok(cause instanceof ContractFunctionRevertedError); assert.equal(cause.data?.errorName, 'RunCapExceeded'); return true;
  });
  await send(guardAddress, guard.abi, buyer, 'closeSession', [session]); assert.equal(await balance(buyer), 20000n);
  assert.equal(await balance(guardAddress), 0n);
  console.log('LOCAL_PASS: two settlements paid 40000; remaining 20000 returned; third distinct quote simulation reverted RunCapExceeded');
  const refundSession = await openSession(); const refundRun = await reserve(await quote(refundSession));
  const buyerBeforeRefund = await balance(buyer);
  await send(guardAddress, guard.abi, lab, 'refund', [refundRun, digest('instrument disconnected')]);
  assert.equal(await balance(buyer) - buyerBeforeRefund, 20000n);
  const beforeRefundClose = await balance(buyer);
  await send(guardAddress, guard.abi, buyer, 'closeSession', [refundSession]);
  assert.equal(await balance(buyer) - beforeRefundClose, 40000n); assert.equal(await balance(lab), 40000n); assert.equal(await balance(guardAddress), 0n);
  console.log('LOCAL_PASS: lab refund returned 20000; closing returned unused 40000; escrow zero');
  const timeoutSession = await openSession(); const timeoutRun = await reserve(await quote(timeoutSession));
  const run = await read(guardAddress, guard.abi, 'runs', [timeoutRun]) as readonly unknown[];
  await c.request({ method: 'evm_setNextBlockTimestamp' as never, params: [Number(run[1])] as never });
  const buyerBeforeTimeout = await balance(buyer);
  // Mine the boundary block before simulation, which reads latest committed state.
  await c.request({ method: 'evm_mine' as never, params: [] as never });
  await send(guardAddress, guard.abi, buyer, 'claimTimeout', [timeoutRun]);
  assert.equal(await balance(buyer) - buyerBeforeTimeout, 20000n);
  const beforeTimeoutClose = await balance(buyer);
  await send(guardAddress, guard.abi, buyer, 'closeSession', [timeoutSession]);
  assert.equal(await balance(buyer) - beforeTimeoutClose, 40000n);
  assert.equal(await balance(lab), 40000n); assert.equal(await balance(buyer), 140000n); assert.equal(await balance(guardAddress), 0n);
  console.log('LOCAL_PASS: buyer timeout returned 20000; closing returned unused 40000; escrow zero');
  console.log(JSON.stringify({ environment: 'Anvil only', tokenAddress, guardAddress, finalLabBalance: (await balance(lab)).toString(), finalBuyerBalance: (await balance(buyer)).toString() }));
} finally { proc.kill('SIGTERM'); }
