export const LEGACY_PRIMARY_ADV_MAX_BYTES = 31;
export const FLAGS_AD_BYTES = [0x02, 0x01, 0x06] as const;

export type AdvByteRole =
  | 'flags-len'
  | 'flags-type'
  | 'flags-value'
  | 'name-len'
  | 'name-type'
  | 'name-value'
  | 'other';

export interface PacketByteToken {
  index: number;
  hex: string;
  role: AdvByteRole;
  label: string;
  isNameValue: boolean;
}

export interface PrimaryAdvInspection {
  hex: string;
  spacedHex: string;
  totalBytes: number;
  maxBytes: number;
  nameBytesLength: number;
  oversized: boolean;
  decodedName: string | null;
  flagsPresent: boolean;
  outcome: 'PASS' | 'FAIL';
  findingCode:
    | 'ADV_NAME_MATCH'
    | 'ADV_NAME_MISSING'
    | 'ADV_NAME_MISMATCH'
    | 'ADV_FLAGS_INVALID'
    | 'ADV_PAYLOAD_MALFORMED';
  explanation: string;
  bytes: PacketByteToken[];
}

function toHexByte(value: number): string {
  return value.toString(16).padStart(2, '0');
}

function parseHexBytes(hex: string): number[] | null {
  const clean = hex.replace(/\s+/g, '').toLowerCase();
  if (clean.length % 2 !== 0 || !/^[0-9a-f]*$/.test(clean)) return null;
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 2) {
    out.push(Number.parseInt(clean.slice(i, i + 2), 16));
  }
  return out;
}

export function decodePrimaryAdvHex(payloadHex: string, expectedName: string): PrimaryAdvInspection {
  const raw = parseHexBytes(payloadHex);
  if (!raw || raw.length === 0) {
    return {
      hex: '',
      spacedHex: '',
      totalBytes: 0,
      maxBytes: LEGACY_PRIMARY_ADV_MAX_BYTES,
      nameBytesLength: 0,
      oversized: false,
      decodedName: null,
      flagsPresent: false,
      outcome: 'FAIL',
      findingCode: 'ADV_PAYLOAD_MALFORMED',
      explanation: 'Payload is empty or invalid hex.',
      bytes: [],
    };
  }

  const tokens: PacketByteToken[] = [];
  let cursor = 0;
  let flagsValid = false;
  let decodedName: string | null = null;
  let nameBytesLength = 0;
  let malformed = false;

  while (cursor < raw.length) {
    const fieldLen = raw[cursor];
    if (fieldLen === 0 || cursor + fieldLen >= raw.length) {
      malformed = true;
      break;
    }
    const adType = raw[cursor + 1];
    const valueBytes = raw.slice(cursor + 2, cursor + 1 + fieldLen);

    if (adType === 0x01) {
      tokens.push({ index: cursor, hex: toHexByte(fieldLen), role: 'flags-len', label: 'Len', isNameValue: false });
      tokens.push({ index: cursor + 1, hex: toHexByte(adType), role: 'flags-type', label: 'Flags', isNameValue: false });
      for (let i = 0; i < valueBytes.length; i++) {
        tokens.push({
          index: cursor + 2 + i,
          hex: toHexByte(valueBytes[i]),
          role: 'flags-value',
          label: `0x${toHexByte(valueBytes[i])}`,
          isNameValue: false,
        });
      }
      if (valueBytes.length === 1 && (valueBytes[0] & 0x06) === 0x06) {
        flagsValid = true;
      }
    } else if (adType === 0x09 || adType === 0x08) {
      tokens.push({ index: cursor, hex: toHexByte(fieldLen), role: 'name-len', label: 'Len', isNameValue: false });
      tokens.push({
        index: cursor + 1,
        hex: toHexByte(adType),
        role: 'name-type',
        label: adType === 0x09 ? 'Name' : 'Short',
        isNameValue: false,
      });
      nameBytesLength = valueBytes.length;
      decodedName = new TextDecoder().decode(new Uint8Array(valueBytes));
      for (let i = 0; i < valueBytes.length; i++) {
        const ch = valueBytes[i] >= 0x20 && valueBytes[i] <= 0x7e ? String.fromCharCode(valueBytes[i]) : '·';
        tokens.push({
          index: cursor + 2 + i,
          hex: toHexByte(valueBytes[i]),
          role: 'name-value',
          label: ch,
          isNameValue: true,
        });
      }
    } else {
      tokens.push({ index: cursor, hex: toHexByte(fieldLen), role: 'other', label: 'Len', isNameValue: false });
      tokens.push({ index: cursor + 1, hex: toHexByte(adType), role: 'other', label: 'Type', isNameValue: false });
      for (let i = 0; i < valueBytes.length; i++) {
        tokens.push({
          index: cursor + 2 + i,
          hex: toHexByte(valueBytes[i]),
          role: 'other',
          label: `0x${toHexByte(valueBytes[i])}`,
          isNameValue: false,
        });
      }
    }

    cursor += 1 + fieldLen;
  }

  const hex = raw.map(toHexByte).join('');
  const spacedHex = raw.map(toHexByte).join(' ');
  const oversized = raw.length > LEGACY_PRIMARY_ADV_MAX_BYTES;

  if (malformed) {
    return {
      hex,
      spacedHex,
      totalBytes: raw.length,
      maxBytes: LEGACY_PRIMARY_ADV_MAX_BYTES,
      nameBytesLength,
      oversized,
      decodedName,
      flagsPresent: flagsValid,
      outcome: 'FAIL',
      findingCode: 'ADV_PAYLOAD_MALFORMED',
      explanation: 'Malformed AD length/type structure inside advertising payload.',
      bytes: tokens,
    };
  }

  if (!flagsValid) {
    return {
      hex,
      spacedHex,
      totalBytes: raw.length,
      maxBytes: LEGACY_PRIMARY_ADV_MAX_BYTES,
      nameBytesLength,
      oversized,
      decodedName,
      flagsPresent: false,
      outcome: 'FAIL',
      findingCode: 'ADV_FLAGS_INVALID',
      explanation: 'Flags AD structure missing or invalid.',
      bytes: tokens,
    };
  }

  if (decodedName === null) {
    return {
      hex,
      spacedHex,
      totalBytes: raw.length,
      maxBytes: LEGACY_PRIMARY_ADV_MAX_BYTES,
      nameBytesLength: 0,
      oversized,
      decodedName: null,
      flagsPresent: true,
      outcome: 'FAIL',
      findingCode: 'ADV_NAME_MISSING',
      explanation: 'Flags present. Device name missing.',
      bytes: tokens,
    };
  }

  if (decodedName !== expectedName) {
    return {
      hex,
      spacedHex,
      totalBytes: raw.length,
      maxBytes: LEGACY_PRIMARY_ADV_MAX_BYTES,
      nameBytesLength,
      oversized,
      decodedName,
      flagsPresent: true,
      outcome: 'FAIL',
      findingCode: 'ADV_NAME_MISMATCH',
      explanation: `Flags present, but primary payload advertises "${decodedName}" instead of "${expectedName}".`,
      bytes: tokens,
    };
  }

  return {
    hex,
    spacedHex,
    totalBytes: raw.length,
    maxBytes: LEGACY_PRIMARY_ADV_MAX_BYTES,
    nameBytesLength,
    oversized,
    decodedName,
    flagsPresent: true,
    outcome: 'PASS',
    findingCode: 'ADV_NAME_MATCH',
    explanation: `Flags present. Complete local name "${decodedName}" matches expected "${expectedName}".`,
    bytes: tokens,
  };
}

export function encodePrimaryAdv(advertisedName: string, expectedName: string): PrimaryAdvInspection {
  const nameBytes = Array.from(new TextEncoder().encode(advertisedName));
  if (nameBytes.length === 0) {
    return decodePrimaryAdvHex('020106', expectedName);
  }

  const totalBytes = FLAGS_AD_BYTES.length + 2 + nameBytes.length;
  const maxNameBytes = LEGACY_PRIMARY_ADV_MAX_BYTES - FLAGS_AD_BYTES.length - 2;
  const payloadBytes = [...FLAGS_AD_BYTES, 1 + nameBytes.length, 0x09, ...nameBytes];
  const decoded = decodePrimaryAdvHex(payloadBytes.map(toHexByte).join(''), expectedName);

  if (totalBytes > LEGACY_PRIMARY_ADV_MAX_BYTES) {
    return {
      ...decoded,
      totalBytes,
      nameBytesLength: nameBytes.length,
      oversized: true,
      outcome: 'FAIL',
      findingCode: 'ADV_PAYLOAD_MALFORMED',
      explanation: `Exceeds legacy primary PDU 31-byte limit: 3 bytes Flags (02 01 06) + 2 bytes Name header (Len + 0x09) + ${nameBytes.length} UTF-8 name bytes = ${totalBytes} bytes (max ${maxNameBytes} name bytes).`,
    };
  }

  return decoded;
}
