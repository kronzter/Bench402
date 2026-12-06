import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { PINNED_EXAMPLE_BASE, REPO_ROOT } from './bench-record.ts';

const execFileAsync = promisify(execFile);

export const CANONICAL_EXAMPLE_C_REL = 'firmware/example/main/ble_adv.c';
export const MAX_DIFF_CHANGED_LINES = 40;
export const MAX_DIFF_BYTES = 64 * 1024;

export interface ChallengeCheckoutVerification {
  compatible: boolean;
  layout?: 'monorepo' | 'standalone';
  bleAdvPath?: string;
  pinnedBase: string;
  reason: string;
}

export async function verifyChallengeCheckout(
  checkoutDir: string,
  pinnedBase: string = PINNED_EXAMPLE_BASE,
): Promise<ChallengeCheckoutVerification> {
  if (!/^[0-9a-f]{40}$/i.test(pinnedBase)) {
    return {
      compatible: false,
      pinnedBase,
      reason: `Pinned base must be a 40-char commit hash, got ${pinnedBase}`,
    };
  }

  const root = resolve(checkoutDir);
  const monorepoPath = join(root, 'firmware', 'example', 'main', 'ble_adv.c');
  const standalonePath = join(root, 'main', 'ble_adv.c');

  let layout: 'monorepo' | 'standalone' | undefined;
  let bleAdvPath: string | undefined;
  if (existsSync(monorepoPath)) {
    layout = 'monorepo';
    bleAdvPath = monorepoPath;
  } else if (existsSync(standalonePath)) {
    layout = 'standalone';
    bleAdvPath = standalonePath;
  }

  if (!layout || !bleAdvPath) {
    return {
      compatible: false,
      pinnedBase,
      reason: 'Incompatible project: missing firmware/example/main/ble_adv.c (or standalone main/ble_adv.c)',
    };
  }

  const source = await readFile(bleAdvPath, 'utf8');
  if (!source.includes('ble_hs_adv_fields') || !source.includes('ble_gap_adv_set_fields')) {
    return {
      compatible: false,
      pinnedBase,
      reason: 'Incompatible ble_adv.c: missing expected NimBLE ble_hs_adv_fields / ble_gap_adv_set_fields baseline',
    };
  }

  return {
    compatible: true,
    layout,
    bleAdvPath,
    pinnedBase: pinnedBase.toLowerCase(),
    reason: `Compatible ${layout} challenge checkout mapped to ${CANONICAL_EXAMPLE_C_REL} @ ${pinnedBase.toLowerCase()}`,
  };
}

export function buildCanonicalExampleDiff(baseContent: string, updatedContent: string): string {
  if (baseContent.includes('\r') || updatedContent.includes('\r')) {
    throw Error('CRLF line endings are rejected; normalize ble_adv.c to LF');
  }
  if (baseContent === updatedContent) {
    return '';
  }

  const a = baseContent.endsWith('\n') ? baseContent.slice(0, -1).split('\n') : baseContent.split('\n');
  const b = updatedContent.endsWith('\n') ? updatedContent.slice(0, -1).split('\n') : updatedContent.split('\n');

  // Myers/LCS line diff
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? 1 + dp[i + 1][j + 1] : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  type Op = { kind: ' ' | '-' | '+'; line: string; oldLine: number; newLine: number };
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  let oldLine = 1;
  let newLine = 1;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      ops.push({ kind: ' ', line: a[i], oldLine, newLine });
      i++;
      j++;
      oldLine++;
      newLine++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ kind: '-', line: a[i], oldLine, newLine });
      i++;
      oldLine++;
    } else {
      ops.push({ kind: '+', line: b[j], oldLine, newLine });
      j++;
      newLine++;
    }
  }
  while (i < m) {
    ops.push({ kind: '-', line: a[i], oldLine, newLine });
    i++;
    oldLine++;
  }
  while (j < n) {
    ops.push({ kind: '+', line: b[j], oldLine, newLine });
    j++;
    newLine++;
  }

  const changedIndices = ops
    .map((op, idx) => (op.kind === ' ' ? -1 : idx))
    .filter((idx) => idx >= 0);

  if (changedIndices.length === 0) return '';
  if (changedIndices.length > MAX_DIFF_CHANGED_LINES) {
    throw Error(`Diff exceeds ${MAX_DIFF_CHANGED_LINES} changed lines (${changedIndices.length} changed)`);
  }

  // Group into hunks with 3 lines of context
  const hunks: Array<{ start: number; end: number }> = [];
  const context = 3;
  for (const idx of changedIndices) {
    const start = Math.max(0, idx - context);
    const end = Math.min(ops.length - 1, idx + context);
    const prev = hunks[hunks.length - 1];
    if (prev && start <= prev.end + 1) {
      prev.end = end;
    } else {
      hunks.push({ start, end });
    }
  }

  const lines: string[] = [
    `diff --git a/${CANONICAL_EXAMPLE_C_REL} b/${CANONICAL_EXAMPLE_C_REL}`,
    `--- a/${CANONICAL_EXAMPLE_C_REL}`,
    `+++ b/${CANONICAL_EXAMPLE_C_REL}`,
  ];

  for (const hunk of hunks) {
    const slice = ops.slice(hunk.start, hunk.end + 1);
    const oldStart = slice[0].oldLine;
    const newStart = slice[0].newLine;
    const oldCount = slice.filter((o) => o.kind !== '+').length;
    const newCount = slice.filter((o) => o.kind !== '-').length;
    lines.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (const op of slice) {
      lines.push(`${op.kind}${op.line}`);
    }
  }

  const diffText = lines.join('\n') + '\n';
  if (Buffer.byteLength(diffText, 'utf8') > MAX_DIFF_BYTES) {
    throw Error(`Diff exceeds ${MAX_DIFF_BYTES} bytes limit`);
  }
  return diffText;
}

export async function prepareChallengeCheckout(options: {
  workspaceDir: string;
  sourceDir?: string;
  repoUrl?: string;
  pinnedBase?: string;
}): Promise<{
  workspaceDir: string;
  bleAdvPath: string;
  baseContent: string;
  pinnedBase: string;
}> {
  const pinnedBase = (options.pinnedBase ?? PINNED_EXAMPLE_BASE).toLowerCase();
  const workspaceDir = resolve(options.workspaceDir);
  let sourceRoot = options.sourceDir ? resolve(options.sourceDir) : undefined;
  let tempCloneDir: string | undefined;

  if (!sourceRoot && options.repoUrl) {
    tempCloneDir = `${workspaceDir}.clone.${process.pid}`;
    await rm(tempCloneDir, { recursive: true, force: true });
    await execFileAsync('git', ['clone', '--quiet', '--no-checkout', options.repoUrl, tempCloneDir], { timeout: 30_000 });
    await execFileAsync('git', ['-C', tempCloneDir, 'checkout', '--quiet', pinnedBase], { timeout: 15_000 });
    sourceRoot = tempCloneDir;
  }

  if (!sourceRoot) {
    sourceRoot = resolve(REPO_ROOT);
  }

  try {
    const check = await verifyChallengeCheckout(sourceRoot, pinnedBase);
    if (!check.compatible || !check.bleAdvPath) {
      throw Error(check.reason);
    }

    const exampleSourceRoot =
      check.layout === 'monorepo' ? join(sourceRoot, 'firmware', 'example') : sourceRoot;
    const destExampleDir = join(workspaceDir, 'firmware', 'example');
    await rm(workspaceDir, { recursive: true, force: true });
    await mkdir(destExampleDir, { recursive: true, mode: 0o700 });

    const safeNames = [
      'CMakeLists.txt',
      'README.md',
      'dependencies.lock',
      'sdkconfig.defaults',
      'main',
    ];
    for (const name of safeNames) {
      const src = join(exampleSourceRoot, name);
      if (existsSync(src)) {
        await cp(src, join(destExampleDir, name), { recursive: true });
      }
    }

    const destBleAdvPath = join(workspaceDir, CANONICAL_EXAMPLE_C_REL);
    const raw = await readFile(destBleAdvPath, 'utf8');
    const baseContent = raw.replace(/\r\n/g, '\n');
    if (baseContent !== raw) {
      await writeFile(destBleAdvPath, baseContent, 'utf8');
    }

    return {
      workspaceDir,
      bleAdvPath: destBleAdvPath,
      baseContent,
      pinnedBase,
    };
  } finally {
    if (tempCloneDir) {
      await rm(tempCloneDir, { recursive: true, force: true });
    }
  }
}
