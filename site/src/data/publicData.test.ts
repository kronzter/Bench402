import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import schema from '../../../schema/bench-v1.schema.json';
import failFixture from '../../../schema/fixtures/bench-fail.json';
import passFixture from '../../../schema/fixtures/bench-pass.json';
import { validateChainProofs, validateProvenanceJoin } from './provenance.ts';
import { BENCH_PUBLIC_DATA } from './publicData.ts';
import publicDataSource from './publicData.ts?raw';

describe('BENCH_PUBLIC_DATA evidence boundary', () => {
  it('validates every recorded bench record against Draft 2020-12 schema and provenance rules', () => {
    const ajv = new Ajv2020({ strict: true, strictTypes: false, allErrors: true });
    addFormats(ajv);
    const validate = ajv.compile(schema);

    expect(BENCH_PUBLIC_DATA.observations.length).toBeGreaterThanOrEqual(5);
    for (const obs of BENCH_PUBLIC_DATA.observations) {
      const ok = validate(obs.record);
      expect(ok, `${obs.id}: ${JSON.stringify(validate.errors)}`).toBe(true);
      expect(() => validateProvenanceJoin(obs)).not.toThrow();
      expect(obs.record.source).not.toBe('fixture');
    }
  });

  it('keeps synthetic fixtures out of publicData and tests them separately', () => {
    const ajv = new Ajv2020({ strict: true, strictTypes: false });
    addFormats(ajv);
    const validate = ajv.compile(schema);

    for (const fixture of [failFixture, passFixture]) {
      expect(validate(fixture)).toBe(true);
      expect(fixture.source).toBe('fixture');
      expect(BENCH_PUBLIC_DATA.observations.some((o) => o.record.jobId === fixture.jobId)).toBe(false);
    }
  });

  it('preserves original capture bytes and labels prepared/hardware-only repairs explicitly', () => {
    const paidFail = BENCH_PUBLIC_DATA.observations.find((o) => o.id === 'm3-paid-fail');
    expect(paidFail).toBeDefined();
    expect(paidFail!.environment).toBe('LIVE_HARDWARE + LIVE_TESTNET');
    expect(paidFail!.record.capture?.primaryPackets[0]?.payloadHex).toBe('020106');
    expect(paidFail!.payment?.terminalKind).toBe('settlement');
    expect(paidFail!.payment?.amountAtomic).toBe('20000');

    const m4Prepared = BENCH_PUBLIC_DATA.observations.find((o) => o.id === 'm4-local-repair-pass');
    expect(m4Prepared).toBeDefined();
    expect(m4Prepared!.environment).toBe('LIVE_HARDWARE');
    expect(m4Prepared!.isPreparedRepair).toBe(true);
    expect(m4Prepared!.payment).toBeUndefined();
    expect(m4Prepared!.record.capture?.primaryPackets[0]?.payloadHex).toBe('0201060a094c616253656e736f72');
  });

  it('publishes a provenance-verified single-session paid replay (Session 7)', () => {
    expect(BENCH_PUBLIC_DATA.paidReplayComplete).toBe(true);
    const s7Fail = BENCH_PUBLIC_DATA.observations.find((o) => o.id === 'session-7-paid-fail');
    const s7Pass = BENCH_PUBLIC_DATA.observations.find((o) => o.id === 'session-7-paid-pass');
    const m4Prepared = BENCH_PUBLIC_DATA.observations.find((o) => o.id === 'm4-local-repair-pass');
    expect(s7Fail?.payment?.sessionId).toBe('7');
    expect(s7Pass?.payment?.sessionId).toBe('7');
    expect(s7Pass?.isPreparedRepair).toBe(false);
    expect(s7Pass?.build?.imageSha256).toBeDefined();
    expect(s7Pass?.build?.imageSha256).not.toBe(m4Prepared?.build?.imageSha256);
  });

  it('attaches full Signet and Sepolia transaction proofs with explorer URLs across paid runs and chainProofs', () => {
    expect(() => validateChainProofs(BENCH_PUBLIC_DATA.chainProofs)).not.toThrow();
    const paidObservations = BENCH_PUBLIC_DATA.observations.filter((o) => o.payment);
    expect(paidObservations.length).toBeGreaterThanOrEqual(6);
    for (const obs of paidObservations) {
      const txs = obs.payment!.transactions ?? [];
      expect(txs.length).toBeGreaterThanOrEqual(2);
      for (const tx of txs) {
        expect(tx.explorerUrl).toMatch(/^https:\/\/signet\.tachibtcscan\.com\/tx\/[0-9a-f]{64}$/);
        expect(tx.status).toBe(1);
        expect(Number(tx.blockHeight)).toBeGreaterThan(0);
      }
    }

    const m5Refund = BENCH_PUBLIC_DATA.observations.find((o) => o.id === 'm5-refund-scanner');
    expect(m5Refund?.payment?.sessionId).toBe('9');
    expect(m5Refund?.payment?.terminalKind).toBe('refund');
    expect(m5Refund?.payment?.transactions?.map((t) => t.stage)).toEqual([
      'openSession',
      'reserve',
      'refund',
      'closeSession',
    ]);

    const ensPublish = BENCH_PUBLIC_DATA.chainProofs.infrastructure.find(
      (t) => t.stage === 'ensPublish',
    );
    expect(ensPublish?.explorerUrl).toMatch(/^https:\/\/sepolia\.etherscan\.io\/tx\/0x[0-9a-f]{64}$/);
    expect(BENCH_PUBLIC_DATA.chainProofs.timeoutDrill.transactions).toHaveLength(4);
  });

  it('keeps simulator scenario free of real run IDs, receipts, charges, and capture timestamps', () => {
    const simText = JSON.stringify(BENCH_PUBLIC_DATA.simulatorScenario);
    expect(simText).not.toContain('p2-m3-live-fail-01');
    expect(simText).not.toContain('2e256008af1373709af7781430a18ac93e997944edeb88531ac0730cb95786c8');
    expect(simText).not.toContain('2026-12-05T');
  });

  it('contains zero private keys, RPC credentials, or auth tokens in generated publicData.ts', () => {
    expect(publicDataSource).not.toMatch(
      /SIGNER_FILE|WORKER_AUTH_TOKEN|BUILD_AUTH_TOKEN|GEMINI_API_KEY|SEPOLIA_RPC_URL|alchemy|infura/i,
    );
  });
});
