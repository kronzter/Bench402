import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildCanonicalExampleDiff,
  prepareChallengeCheckout,
  verifyChallengeCheckout,
} from '../src/challenge-checkout.ts';
import { PINNED_EXAMPLE_BASE } from '../src/bench-record.ts';

test('verifyChallengeCheckout accepts bench402 layout and standalone compatible checkout, and rejects incompatible project', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'challenge-checkout-'));
  try {
    // 1. Standard bench402 checkout
    const monorepoDir = join(dir, 'mono');
    await mkdir(join(monorepoDir, 'firmware/example/main'), { recursive: true });
    await writeFile(
      join(monorepoDir, 'firmware/example/main/ble_adv.c'),
      'static void advertise(void) {\n    struct ble_hs_adv_fields fields = {0};\n    ble_gap_adv_set_fields(&fields);\n}\n',
    );
    const monoRes = await verifyChallengeCheckout(monorepoDir, PINNED_EXAMPLE_BASE);
    assert.equal(monoRes.compatible, true);
    assert.equal(monoRes.layout, 'monorepo');

    // 2. Separate compatible standalone checkout (main/ble_adv.c at root)
    const standaloneDir = join(dir, 'standalone');
    await mkdir(join(standaloneDir, 'main'), { recursive: true });
    await writeFile(
      join(standaloneDir, 'main/ble_adv.c'),
      'static void advertise(void) {\n    struct ble_hs_adv_fields fields = {0};\n    ble_gap_adv_set_fields(&fields);\n}\n',
    );
    const standaloneRes = await verifyChallengeCheckout(standaloneDir, PINNED_EXAMPLE_BASE);
    assert.equal(standaloneRes.compatible, true);
    assert.equal(standaloneRes.layout, 'standalone');

    // 3. Incompatible project (e.g. random Node app, no ble_adv.c)
    const badDir = join(dir, 'incompatible');
    await mkdir(badDir, { recursive: true });
    await writeFile(join(badDir, 'index.js'), 'console.log("not esp32");\n');
    const badRes = await verifyChallengeCheckout(badDir, PINNED_EXAMPLE_BASE);
    assert.equal(badRes.compatible, false);
    assert.match(badRes.reason, /incompatible|ble_adv\.c/i);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('buildCanonicalExampleDiff maps standalone path to firmware/example/main/ble_adv.c, enforces LF and 40-line/64KiB bounds', () => {
  const base = 'line1\nline2\nline3\n';
  const updated = 'line1\nline2\nconst char *name = "LabSensor";\nline3\n';
  const diff = buildCanonicalExampleDiff(base, updated);
  assert.match(diff, /^diff --git a\/firmware\/example\/main\/ble_adv\.c b\/firmware\/example\/main\/ble_adv\.c/m);
  assert.doesNotMatch(diff, /\r\n/);

  // Rejects >40 changed lines
  const huge = Array.from({ length: 45 }, (_, i) => `int x${i} = ${i};`).join('\n') + '\n';
  assert.throws(() => buildCanonicalExampleDiff(base, huge), /40/);
});

test('prepareChallengeCheckout copies only firmware/example without leaking .env or server secrets', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'challenge-isolate-'));
  try {
    const fakeRepo = join(dir, 'repo');
    await mkdir(join(fakeRepo, 'firmware/example/main'), { recursive: true });
    await mkdir(join(fakeRepo, 'server/.operations'), { recursive: true });
    await writeFile(join(fakeRepo, '.env'), 'SECRET_KEY=do_not_copy\n');
    await writeFile(join(fakeRepo, 'server/.operations/op.signed.json'), '{"hex":"deadbeef"}\n');
    await writeFile(
      join(fakeRepo, 'firmware/example/main/ble_adv.c'),
      'static void advertise(void) {\n    struct ble_hs_adv_fields fields = {0};\n    ble_gap_adv_set_fields(&fields);\n}\n',
    );

    const isolated = join(dir, 'isolated-workspace');
    await prepareChallengeCheckout({ sourceDir: fakeRepo, workspaceDir: isolated, pinnedBase: PINNED_EXAMPLE_BASE });

    const { existsSync } = await import('node:fs');
    assert.equal(existsSync(join(isolated, 'firmware/example/main/ble_adv.c')), true);
    assert.equal(existsSync(join(isolated, '.env')), false);
    assert.equal(existsSync(join(isolated, 'server/.operations/op.signed.json')), false);

    const incompatible = join(dir, 'bad-repo');
    await mkdir(incompatible, { recursive: true });
    await writeFile(join(incompatible, 'README.md'), 'not esp32\n');
    await assert.rejects(
      () => prepareChallengeCheckout({ sourceDir: incompatible, workspaceDir: join(dir, 'bad-ws'), pinnedBase: PINNED_EXAMPLE_BASE }),
      /Incompatible project/i,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
