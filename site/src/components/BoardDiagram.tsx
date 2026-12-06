import { useState } from 'react';
import type { BenchIdentityMetadata } from '../data/types.ts';

interface BoardDiagramProps {
  identity: BenchIdentityMetadata;
}

export function BoardDiagram({ identity }: BoardDiagramProps) {
  const [photoUnavailable, setPhotoUnavailable] = useState(false);

  return (
    <aside className="board-card" aria-label="Physical bench boards">
      <div className="instrument-header" style={{ color: 'var(--ink-secondary)', marginBottom: 10 }}>
        <span>Physical Bench · {identity.benchId}</span>
        <span>2 × ESP32-S3 DevKitC-1</span>
      </div>

      <div className="board-photo-slot">
        {!photoUnavailable ? (
          <img
            src="/images/boards.jpg"
            alt="ESP32-S3 Board A (DUT sender) and Board B (BLE scanner receiver) connected over USB"
            style={{ width: '100%', borderRadius: 6, display: 'block' }}
            onError={() => setPhotoUnavailable(true)}
          />
        ) : (
          <div data-testid="board-photo-placeholder">
            <svg
              viewBox="0 0 420 130"
              role="img"
              aria-label="Board A DUT sender transmitting BLE advertisements to Board B scanner receiver"
              style={{ width: '100%', height: 'auto', display: 'block' }}
            >
              <rect x="10" y="18" width="160" height="92" rx="8" fill="#182029" stroke="#2a3441" />
              <text x="24" y="42" fill="#edf1f7" fontSize="13" fontWeight="700" fontFamily="monospace">
                Board A · Sender (DUT)
              </text>
              <text x="24" y="64" fill="#9aa7b8" fontSize="11" fontFamily="monospace">
                MAC {identity.dutAddress}
              </text>
              <text x="24" y="84" fill="#fbbf24" fontSize="11" fontFamily="monospace">
                UART + BLE ADV_IND
              </text>

              <line x1="176" y1="64" x2="244" y2="64" stroke="#c24914" strokeWidth="2.5" strokeDasharray="5 4" />
              <polygon points="244,58 254,64 244,70" fill="#c24914" />
              <text x="184" y="52" fill="#c24914" fontSize="10" fontWeight="700" fontFamily="monospace">
                RF AIR
              </text>

              <rect x="256" y="18" width="154" height="92" rx="8" fill="#182029" stroke="#2a3441" />
              <text x="270" y="42" fill="#edf1f7" fontSize="13" fontWeight="700" fontFamily="monospace">
                Board B · Receiver
              </text>
              <text x="270" y="64" fill="#9aa7b8" fontSize="11" fontFamily="monospace">
                Trusted Scanner
              </text>
              <text x="270" y="84" fill="#4ade80" fontSize="11" fontFamily="monospace">
                Golden + Primary Capture
              </text>
            </svg>
            <p style={{ margin: '8px 0 0', fontSize: '0.78rem', color: 'var(--ink-muted)' }}>
              Board photo placeholder — add <code className="mono">site/public/images/boards.jpg</code> to display the bench photograph.
            </p>
          </div>
        )}
      </div>

      <div className="board-roles">
        <div className="board-role-box">
          <strong>Board A · Sender (DUT)</strong>
          <div className="mono" style={{ fontSize: '0.76rem', color: 'var(--ink-secondary)', marginTop: 4 }}>
            USB {identity.dutSerialId.slice(0, 12)}…
          </div>
          <div className="mono" style={{ fontSize: '0.76rem', color: 'var(--ink-secondary)' }}>
            BLE {identity.dutAddress}
          </div>
        </div>
        <div className="board-role-box">
          <strong>Board B · Receiver (Scanner)</strong>
          <div className="mono" style={{ fontSize: '0.76rem', color: 'var(--ink-secondary)', marginTop: 4 }}>
            USB {identity.instrumentSerialId.slice(0, 12)}…
          </div>
          <div style={{ fontSize: '0.76rem', color: 'var(--ink-secondary)' }}>
            Pinned control beacon + {identity.windowMs} ms RF window
          </div>
        </div>
      </div>
    </aside>
  );
}
