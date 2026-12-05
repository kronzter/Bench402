import { mkdir, open, readFile, readdir, unlink, link } from 'node:fs/promises';
import { dirname, join } from 'node:path';
export async function syncDir(dirPath: string): Promise<void> {
  // Windows/libuv does not support opening or fsyncing directory handles via fs.open(dir, 'r').
  if (process.platform === 'win32') return;
  const dir = await open(dirPath, 'r');
  try {
    await dir.sync();
  } finally {
    await dir.close();
  }
}

export async function durableCreate(path: string, data: unknown) {
  // Serialize before touching the filesystem; publish only a fully synced file.
  const serialized = JSON.stringify(data, null, 2) + '\n';
  const temporary = `${path}.${process.pid}.${crypto.randomUUID()}.tmp`;
  const file = await open(temporary, 'wx', 0o600);
  try {
    try { await file.writeFile(serialized); await file.sync(); } finally { await file.close(); }
    await link(temporary, path); // atomic, never overwrites an existing operation
    await syncDir(dirname(path));
  } finally { await unlink(temporary); }
}
// Fail closed after crashes: operator reconciles any signed hash before removing a stale lock.
export async function withSignerLock<T>(root: string, pubKey: string, action: () => Promise<T>): Promise<T> {
  // Parent must already exist; sync its new directory entry before any signing.
  try { await mkdir(root, { mode: 0o700 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  await syncDir(dirname(root));
  const path = join(root, `${pubKey}.lock`);
  try { await durableCreate(path, { pid: process.pid, createdAt: new Date().toISOString() }); }
  catch { throw Error('Signer locked: reconcile existing operations before removing a stale lock'); }
  try { return await action(); } finally { await unlink(path); }
}
export interface SignedOperationRecord {
  operationId: string;
  mode: string;
  pubKey: string;
  sender: string;
  hash: string;
  nonce?: string;
  contract?: string;
  recipient?: string;
  before?: string;
  amount?: string;
  token?: string;
  lab?: string;
  leaseDuration?: string;
  predictedContract?: string;
  [key: string]: unknown;
}

export interface SignerOperationSummary {
  operationId: string;
  mode: string;
  pubKey: string;
  status: 'intent-only' | 'signed-pending' | 'completed' | 'corrupt';
  hash?: string;
  intentPath: string;
  signedPath?: string;
  completePath?: string;
}

export async function readSignedOperation(path: string): Promise<SignedOperationRecord> {
  const op = JSON.parse(await readFile(path, 'utf8')) as Partial<SignedOperationRecord>;
  if (!op || typeof op.operationId !== 'string' || !op.operationId || typeof op.pubKey !== 'string' || !op.pubKey || typeof op.sender !== 'string' || !op.sender || typeof op.hash !== 'string' || !op.hash || typeof op.mode !== 'string' || !op.mode) {
    throw Error('Invalid .signed.json operation record');
  }
  return op as SignedOperationRecord;
}

export async function listSignerOperations(root: string, pubKey: string): Promise<SignerOperationSummary[]> {
  let entries: string[];
  try { entries = await readdir(root); } catch (err) { if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []; throw err; }
  const summaries: SignerOperationSummary[] = [];
  for (const name of entries.sort()) {
    if (!name.endsWith('.intent.json')) continue;
    const intentPath = join(root, name);
    const intent = JSON.parse(await readFile(intentPath, 'utf8')) as { operationId?: string; mode?: string; pubKey?: string };
    if (intent.pubKey !== pubKey || typeof intent.operationId !== 'string') continue;
    const base = name.slice(0, -'.intent.json'.length);
    const signedPath = join(root, `${base}.signed.json`);
    const completePath = join(root, `${base}.complete.json`);
    let signed: SignedOperationRecord | null = null;
    let hasSigned = false;
    try { signed = await readSignedOperation(signedPath); hasSigned = true; } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        summaries.push({ operationId: intent.operationId, mode: intent.mode ?? 'unknown', pubKey, status: 'corrupt', intentPath, signedPath });
        continue;
      }
    }
    try {
      const completed = JSON.parse(await readFile(completePath, 'utf8')) as { hash?: unknown; state?: unknown; receipt?: { status?: unknown } };
      if (typeof completed.hash === 'string' && completed.hash && completed.state === 'committed' && completed.receipt?.status === 1) {
        summaries.push({ operationId: intent.operationId, mode: intent.mode ?? 'unknown', pubKey, status: 'completed', hash: completed.hash, intentPath, ...(hasSigned ? { signedPath } : {}), completePath });
      } else {
        summaries.push({ operationId: intent.operationId, mode: intent.mode ?? 'unknown', pubKey, status: 'corrupt', ...(signed ? { hash: signed.hash, signedPath } : {}), intentPath, completePath });
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        summaries.push({ operationId: intent.operationId, mode: intent.mode ?? 'unknown', pubKey, status: signed ? 'signed-pending' : 'intent-only', ...(signed ? { hash: signed.hash, signedPath } : {}), intentPath });
      } else {
        summaries.push({ operationId: intent.operationId, mode: intent.mode ?? 'unknown', pubKey, status: 'corrupt', ...(signed ? { hash: signed.hash, signedPath } : {}), intentPath, completePath });
      }
    }
  }
  return summaries;
}

export async function assertNoUnresolved(root: string, pubKey: string) {
  for (const name of await readdir(root)) {
    if (!name.endsWith('.intent.json')) continue;
    const intent = JSON.parse(await readFile(join(root, name), 'utf8'));
    if (intent.pubKey !== pubKey) continue;
    try {
      const completed = JSON.parse(await readFile(join(root, name.replace('.intent.json', '.complete.json')), 'utf8'));
      if (typeof completed.hash !== 'string' || !completed.hash || completed.state !== 'committed' || completed.receipt?.status !== 1) throw Error('Incomplete proof');
    }
    catch { throw Error(`Unresolved operation ${intent.operationId}: query its original signed transaction before a new write`); }
  }
}
