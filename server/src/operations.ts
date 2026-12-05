import { mkdir, open, readFile, readdir, unlink, link } from 'node:fs/promises';
import { dirname, join } from 'node:path';
export async function durableCreate(path: string, data: unknown) {
  // Serialize before touching the filesystem; publish only a fully synced file.
  const serialized = JSON.stringify(data, null, 2) + '\n';
  const temporary = `${path}.${process.pid}.${crypto.randomUUID()}.tmp`;
  const file = await open(temporary, 'wx', 0o600);
  try {
    try { await file.writeFile(serialized); await file.sync(); } finally { await file.close(); }
    await link(temporary, path); // atomic, never overwrites an existing operation
    const directory = await open(dirname(path), 'r');
    try { await directory.sync(); } finally { await directory.close(); }
  } finally { await unlink(temporary); }
}
// Fail closed after crashes: operator reconciles any signed hash before removing a stale lock.
export async function withSignerLock<T>(root: string, pubKey: string, action: () => Promise<T>): Promise<T> {
  // Parent must already exist; sync its new directory entry before any signing.
  try { await mkdir(root, { mode: 0o700 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const parent = await open(dirname(root), 'r');
  try { await parent.sync(); } finally { await parent.close(); }
  const path = join(root, `${pubKey}.lock`);
  try { await durableCreate(path, { pid: process.pid, createdAt: new Date().toISOString() }); }
  catch { throw Error('Signer locked: reconcile existing operations before removing a stale lock'); }
  try { return await action(); } finally { await unlink(path); }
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
