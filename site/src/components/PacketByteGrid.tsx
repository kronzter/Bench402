import type { PrimaryAdvInspection } from '../sim/bleAdv.ts';

interface PacketByteGridProps {
  inspection: PrimaryAdvInspection;
  expectedName: string;
  testIdPrefix?: string;
}

export function PacketByteGrid({ inspection, expectedName, testIdPrefix = 'sim' }: PacketByteGridProps) {
  return (
    <div>
      <div className="bytes-strip" aria-label="Primary advertising payload bytes">
        {inspection.bytes.map((tok) => (
          <span
            key={`${tok.index}-${tok.hex}`}
            className={`byte-chip ${tok.isNameValue ? 'byte-name' : ''}`}
            data-testid={tok.isNameValue ? `${testIdPrefix}-byte-name-value` : undefined}
            title={`${tok.role}: 0x${tok.hex}`}
          >
            <span className="byte-hex">{tok.hex.toUpperCase()}</span>
            <span className="byte-tag">{tok.label}</span>
          </span>
        ))}
      </div>
      {inspection.findingCode === 'ADV_NAME_MISSING' && (
        <div className="missing-marker">
          Outside captured bytes: Complete Local Name (0x09) missing — expected &quot;{expectedName}&quot;
        </div>
      )}
    </div>
  );
}
