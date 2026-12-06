import { describe, expect, it } from 'vitest';
import { decodePrimaryAdvHex, encodePrimaryAdv } from './bleAdv.ts';

describe('BLE primary advertising codec (legacy 31-byte PDU)', () => {
  it('encodes absent name as Flags-only 02 01 06 with ADV_NAME_MISSING', () => {
    const res = encodePrimaryAdv('', 'LabSensor');
    expect(res.oversized).toBe(false);
    expect(res.totalBytes).toBe(3);
    expect(res.hex).toBe('020106');
    expect(res.spacedHex).toBe('02 01 06');
    expect(res.outcome).toBe('FAIL');
    expect(res.findingCode).toBe('ADV_NAME_MISSING');
    expect(res.bytes.every((b) => !b.isNameValue)).toBe(true);
  });

  it('encodes matching LabSensor name as 02 01 06 0a 09 4c 61 62 53 65 6e 73 6f 72 and highlights only name value bytes', () => {
    const res = encodePrimaryAdv('LabSensor', 'LabSensor');
    expect(res.oversized).toBe(false);
    expect(res.totalBytes).toBe(14);
    expect(res.hex).toBe('0201060a094c616253656e736f72');
    expect(res.spacedHex).toBe('02 01 06 0a 09 4c 61 62 53 65 6e 73 6f 72');
    expect(res.outcome).toBe('PASS');
    expect(res.findingCode).toBe('ADV_NAME_MATCH');

    const highlighted = res.bytes.filter((b) => b.isNameValue).map((b) => b.hex);
    expect(highlighted).toEqual(['4c', '61', '62', '53', '65', '6e', '73', '6f', '72']);
    expect(res.bytes[3].hex).toBe('0a');
    expect(res.bytes[3].isNameValue).toBe(false);
    expect(res.bytes[4].hex).toBe('09');
    expect(res.bytes[4].isNameValue).toBe(false);
  });

  it('encodes a different name as ADV_NAME_MISMATCH', () => {
    const res = encodePrimaryAdv('WrongSensor', 'LabSensor');
    expect(res.oversized).toBe(false);
    expect(res.outcome).toBe('FAIL');
    expect(res.findingCode).toBe('ADV_NAME_MISMATCH');
    expect(res.decodedName).toBe('WrongSensor');
  });

  it('enforces the 31-byte legacy limit accounting for 3-byte flags and 2-byte name header', () => {
    const atLimit = encodePrimaryAdv('A'.repeat(26), 'LabSensor');
    expect(atLimit.oversized).toBe(false);
    expect(atLimit.totalBytes).toBe(31);

    const overAscii = encodePrimaryAdv('A'.repeat(27), 'LabSensor');
    expect(overAscii.oversized).toBe(true);
    expect(overAscii.totalBytes).toBe(32);
    expect(overAscii.explanation).toMatch(/31-byte/i);
    expect(overAscii.explanation).toMatch(/Flags/i);

    const overUtf8 = encodePrimaryAdv('é'.repeat(14), 'LabSensor');
    expect(overUtf8.oversized).toBe(true);
    expect(overUtf8.totalBytes).toBe(33);
  });

  it('decodes real captured primary packets identically', () => {
    const failDecoded = decodePrimaryAdvHex('020106', 'LabSensor');
    expect(failDecoded.outcome).toBe('FAIL');
    expect(failDecoded.findingCode).toBe('ADV_NAME_MISSING');
    expect(failDecoded.decodedName).toBeNull();

    const passDecoded = decodePrimaryAdvHex('0201060a094c616253656e736f72', 'LabSensor');
    expect(passDecoded.outcome).toBe('PASS');
    expect(passDecoded.findingCode).toBe('ADV_NAME_MATCH');
    expect(passDecoded.decodedName).toBe('LabSensor');
    expect(passDecoded.bytes.filter((b) => b.isNameValue).map((b) => b.hex)).toEqual([
      '4c',
      '61',
      '62',
      '53',
      '65',
      '6e',
      '73',
      '6f',
      '72',
    ]);
  });
});
