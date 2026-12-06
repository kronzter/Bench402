import { useState } from 'react';
import type { RecordedObservation } from '../data/types.ts';
import { decodePrimaryAdvHex } from '../sim/bleAdv.ts';
import { EvidenceDisclosure } from './EvidenceDisclosure.tsx';
import { PacketByteGrid } from './PacketByteGrid.tsx';

interface RecordedRunPanelProps {
  observations: RecordedObservation[];
  paidReplayComplete: boolean;
  paidReplayNotice: string;
  onAnnounce?: (msg: string) => void;
}

export function RecordedRunPanel({
  observations,
  paidReplayComplete,
  paidReplayNotice,
  onAnnounce,
}: RecordedRunPanelProps) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const active = observations[selectedIndex] ?? observations[0];

  const firstPacket = active.record.capture?.primaryPackets[0];
  const decoded = firstPacket ? decodePrimaryAdvHex(firstPacket.payloadHex, active.record.expectedName) : null;

  function selectObservation(index: number) {
    const clamped = Math.max(0, Math.min(observations.length - 1, index));
    setSelectedIndex(clamped);
    onAnnounce?.(`Inspecting recorded observation: ${observations[clamped].label}`);
  }

  return (
    <div role="tabpanel" aria-label="Recorded run">
      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 6 }}>
          <span className="pill pill-warn">Provenance Boundary</span>
          <span className="pill pill-sim">
            {paidReplayComplete ? 'Complete single-session paid replay' : 'Partial public replay · inspect separately'}
          </span>
        </div>
        <p style={{ margin: '4px 0 0', color: 'var(--ink-secondary)' }}>{paidReplayNotice}</p>
      </div>

      <div className="card">
        <div className="section-header" style={{ marginBottom: 14 }}>
          <div>
            <span className="pill pill-sim">
              Observation {selectedIndex + 1} of {observations.length}
            </span>
            <h3 style={{ margin: '6px 0 2px' }}>{active.label}</h3>
            <p style={{ margin: 0, color: 'var(--ink-secondary)', fontSize: '0.9rem' }}>
              Source: <code className="mono">{active.sourcePath}</code> · Rev{' '}
              <code className="mono">{active.testedRevision}</code> · Capture {active.captureTime}
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={selectedIndex === 0}
              onClick={() => selectObservation(selectedIndex - 1)}
            >
              Previous observation
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={selectedIndex === observations.length - 1}
              onClick={() => selectObservation(selectedIndex + 1)}
            >
              Next observation
            </button>
          </div>
        </div>

        <div className="step-strip" role="list" aria-label="Recorded observations">
          {observations.map((obs, idx) => (
            <button
              key={obs.id}
              type="button"
              className={`step-pill ${idx === selectedIndex ? 'step-pill-active' : ''}`}
              aria-current={idx === selectedIndex ? 'true' : undefined}
              onClick={() => selectObservation(idx)}
            >
              {obs.label}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
          <span
            className={`pill ${
              active.record.outcome === 'PASS'
                ? 'pill-pass'
                : active.record.outcome === 'FAIL'
                  ? 'pill-fail'
                  : 'pill-warn'
            }`}
          >
            {active.record.outcome} · {active.record.finding.code}
          </span>
          <span className="pill pill-sim">{active.environment}</span>
          {active.isPreparedRepair && <span className="pill pill-warn">Prepared repair</span>}
          {!active.payment && <span className="pill pill-warn">Hardware-only · no payment fields</span>}
        </div>

        {active.summary && <p style={{ margin: '0 0 12px', color: 'var(--ink-secondary)' }}>{active.summary}</p>}

        <div className="grid-2">
          <div className="instrument-panel">
            <div className="instrument-header">
              <span>What the chip said · UART</span>
              <span className="pill pill-dark-pass">Self-report</span>
            </div>
            <pre className="uart-box">
              {active.record.uart?.excerpt.split('\n').slice(-5).join('\n') ?? 'No UART excerpt recorded'}
            </pre>
          </div>

          <div className="instrument-panel">
            <div className="instrument-header">
              <span>What the air contained · Board B RF</span>
              <span className={`pill ${active.record.outcome === 'PASS' ? 'pill-dark-pass' : 'pill-dark-fail'}`}>
                {active.record.finding.code}
              </span>
            </div>
            {decoded ? (
              <>
                <PacketByteGrid inspection={decoded} expectedName={active.record.expectedName} testIdPrefix="rec" />
                <div className="finding-banner">
                  <strong>{active.record.finding.detail}</strong>
                </div>
              </>
            ) : (
              <pre className="uart-box">No capture packets ({active.record.finding.detail})</pre>
            )}
          </div>
        </div>

        <div className="grid-2" style={{ marginTop: 14 }}>
          <div className="kv-item">
            <div className="kv-label">Measurement finding</div>
            <strong>
              {active.record.outcome} · {active.record.finding.code}
            </strong>
            <div style={{ fontSize: '0.84rem', color: 'var(--ink-secondary)', marginTop: 4 }}>
              {active.record.finding.detail}
            </div>
          </div>

          <div className="kv-item">
            <div className="kv-label">
              {active.payment ? `Payment · ${active.payment.terminalState}` : 'Payment status'}
            </div>
            {active.payment ? (
              <>
                <strong>
                  {active.payment.terminalKind === 'settlement'
                    ? `Settled ${active.payment.amountAtomic} atomic ${active.payment.tokenSymbol} to lab`
                    : `Refunded ${active.payment.amountAtomic} atomic ${active.payment.tokenSymbol} to buyer`}
                </strong>
                <div style={{ fontSize: '0.84rem', color: 'var(--ink-secondary)', marginTop: 4 }}>
                  Session {active.payment.sessionId} · Run {active.payment.runId} ·{' '}
                  {active.payment.terminalKind === 'settlement' ? 'RunSettled' : 'RunRefunded'} committed
                </div>
              </>
            ) : (
              <>
                <strong>No Signet payment</strong>
                <div style={{ fontSize: '0.84rem', color: 'var(--ink-secondary)', marginTop: 4 }}>
                  {active.notes ?? 'Standalone hardware verification observation.'}
                </div>
              </>
            )}
          </div>
        </div>

        {active.build?.patchText && (
          <details className="disclosure" open>
            <summary>
              {active.isPreparedRepair ? 'Prepared repair diff' : 'Submitted diff'} ({active.build.sourcePath})
            </summary>
            <div className="disclosure-body">
              <pre className="uart-box" style={{ marginTop: 10 }}>
                {active.build.patchText}
              </pre>
            </div>
          </details>
        )}

        <EvidenceDisclosure observation={active} />
      </div>
    </div>
  );
}
