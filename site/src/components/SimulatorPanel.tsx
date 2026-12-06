import { useState } from 'react';
import type { RecordedObservation, SimulatorScenario } from '../data/types.ts';
import { decodePrimaryAdvHex, encodePrimaryAdv, LEGACY_PRIMARY_ADV_MAX_BYTES } from '../sim/bleAdv.ts';
import { PacketByteGrid } from './PacketByteGrid.tsx';

interface SimulatorPanelProps {
  scenario: SimulatorScenario;
  recordedRepair?: RecordedObservation;
  onAnnounce?: (msg: string) => void;
}

export function SimulatorPanel({ scenario, recordedRepair, onAnnounce }: SimulatorPanelProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [editedName, setEditedName] = useState('');
  const [hasEdited, setHasEdited] = useState(false);

  const steps = scenario.steps;
  const activeStep = steps[stepIndex] ?? steps[0];
  const inspection = encodePrimaryAdv(editedName, scenario.expectedName);
  const baselineDecoded = decodePrimaryAdvHex(scenario.baselinePrimaryHex, scenario.expectedName);
  const repairedDecoded = decodePrimaryAdvHex(scenario.repairedPrimaryHex, scenario.expectedName);
  const recordedPacketHex = recordedRepair?.record.capture?.primaryPackets[0]?.payloadHex ?? scenario.repairedPrimaryHex;

  function goToStep(next: number) {
    const clamped = Math.max(0, Math.min(steps.length - 1, next));
    setStepIndex(clamped);
    onAnnounce?.(`Simulator step ${clamped + 1} of ${steps.length}: ${steps[clamped].title}`);
  }

  function handleNameEdit(nextName: string) {
    setEditedName(nextName);
    setHasEdited(true);
    const nextRes = encodePrimaryAdv(nextName, scenario.expectedName);
    onAnnounce?.(`Simulator prediction updated: ${nextRes.findingCode} (${nextRes.totalBytes} of 31 bytes)`);
  }

  function handleReset() {
    setStepIndex(0);
    setEditedName('');
    setHasEdited(false);
    onAnnounce?.('Simulator reset to baseline step 1.');
  }

  return (
    <div className="card" role="tabpanel" aria-label="Simulator">
      <div className="section-header" style={{ marginBottom: 14 }}>
        <div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 6 }}>
            <span className="pill pill-sim">Scripted walkthrough · runs in your browser</span>
            <span className="pill pill-sim">
              Step {stepIndex + 1} of {steps.length}
            </span>
          </div>
          <h3 style={{ margin: '4px 0 4px' }}>{scenario.title}</h3>
          <p style={{ margin: 0, color: 'var(--ink-secondary)' }}>
            Browser-local prediction only. Run IDs, charges, receipts, and capture timestamps belong exclusively to actual
            observations.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-sm"
            disabled={stepIndex === 0}
            onClick={() => goToStep(stepIndex - 1)}
          >
            Previous step
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={stepIndex === steps.length - 1}
            onClick={() => goToStep(stepIndex + 1)}
          >
            Next step
          </button>
          <button type="button" className="btn btn-sm" onClick={handleReset}>
            Reset simulator
          </button>
        </div>
      </div>

      <div className="step-strip" role="list" aria-label="Walkthrough steps">
        {steps.map((step, idx) => (
          <button
            key={step.id}
            type="button"
            className={`step-pill ${idx === stepIndex ? 'step-pill-active' : ''}`}
            aria-current={idx === stepIndex ? 'step' : undefined}
            onClick={() => goToStep(idx)}
          >
            {step.title}
          </button>
        ))}
      </div>

      <div className="card" style={{ background: 'var(--bg-surface)', marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
          <strong>{activeStep.title}</strong>
          <span className="mono" style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>
            {activeStep.commandLabel}
          </span>
        </div>
        <p style={{ margin: '0 0 12px', color: 'var(--ink-secondary)' }}>{activeStep.summary}</p>

        {stepIndex === 0 && (
          <div className="instrument-panel">
            <div className="instrument-header">
              <span>What the chip said · Board A UART</span>
              <span className="pill pill-dark-pass">Self-report OK</span>
            </div>
            <pre className="uart-box">{scenario.uartExcerpt}</pre>
          </div>
        )}

        {stepIndex === 1 && (
          <div className="instrument-panel">
            <div className="instrument-header">
              <span>What the air contained · Primary ADV_IND</span>
              <span className="pill pill-dark-fail">FAIL · {baselineDecoded.findingCode}</span>
            </div>
            <PacketByteGrid inspection={baselineDecoded} expectedName={scenario.expectedName} testIdPrefix="walk-base" />
            <div className="finding-banner">
              <strong>{baselineDecoded.explanation}</strong>
            </div>
          </div>
        )}

        {stepIndex === 2 && (
          <div className="instrument-panel">
            <div className="instrument-header">
              <span>Repair diff · firmware/example/main/ble_adv.c</span>
              <span className="pill pill-dark-pass">4 added lines</span>
            </div>
            <pre className="uart-box">{scenario.repairedPatch}</pre>
          </div>
        )}

        {stepIndex === 3 && (
          <div className="instrument-panel">
            <div className="instrument-header">
              <span>Predicted primary payload · Simulator prediction</span>
              <span className="pill pill-dark-pass">PASS · {repairedDecoded.findingCode}</span>
            </div>
            <p className="mono" style={{ margin: '0 0 10px', fontSize: '0.86rem' }}>
              {repairedDecoded.spacedHex}
            </p>
            <PacketByteGrid inspection={repairedDecoded} expectedName={scenario.expectedName} testIdPrefix="walk-pred" />
            <div className="finding-banner">
              <strong>{repairedDecoded.explanation}</strong>
            </div>
          </div>
        )}

        {stepIndex === 4 && (
          <div className="grid-2">
            <div className="instrument-panel">
              <div className="instrument-header">
                <span>Simulator prediction</span>
                <span className="pill pill-dark-pass">{repairedDecoded.totalBytes} bytes</span>
              </div>
              <p className="mono" style={{ margin: 0 }}>{repairedDecoded.spacedHex}</p>
            </div>
            <div className="instrument-panel">
              <div className="instrument-header">
                <span>Recorded hardware capture</span>
                <span className="pill pill-warn">Prepared repair · Hardware-only</span>
              </div>
              <p className="mono" style={{ margin: '0 0 6px' }}>
                {recordedPacketHex.match(/.{1,2}/g)?.join(' ')}
              </p>
              <div style={{ fontSize: '0.8rem', color: 'var(--panel-muted)' }}>
                Source: {recordedRepair?.sourcePath ?? 'evidence/p1/4/local/p1-m4-repair-04/result.json'} ·{' '}
                {recordedPacketHex === repairedDecoded.hex ? 'Exact byte-for-byte match' : 'Differs'}
              </div>
            </div>
          </div>
        )}
      </div>

      <div style={{ borderTop: '1px solid var(--border-hair)', paddingTop: 16 }}>
        <div className="section-header" style={{ marginBottom: 10 }}>
          <div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 4 }}>
              <h4 style={{ margin: 0 }}>Editable primary packet workbench</h4>
              <span className="pill pill-sim">
                {hasEdited ? 'Simulator prediction (edited)' : 'Simulator prediction'}
              </span>
            </div>
            <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--ink-secondary)' }}>
              Expected recipe target: <code className="mono">{scenario.expectedName}</code> ({scenario.recipe}). Legacy
              primary PDU allows {LEGACY_PRIMARY_ADV_MAX_BYTES} bytes total (3 bytes Flags + 2 bytes Name header + max 26
              UTF-8 name bytes).
            </p>
          </div>
        </div>

        <div className="grid-2" style={{ alignItems: 'start' }}>
          <div>
            <label htmlFor="sim-name-input" style={{ display: 'block', fontWeight: 600, marginBottom: 6 }}>
              Advertised device name (Complete Local Name 0x09)
            </label>
            <input
              id="sim-name-input"
              type="text"
              className="text-input"
              value={editedName}
              placeholder="Leave empty for Flags-only (02 01 06)"
              onChange={(e) => handleNameEdit(e.target.value)}
            />
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
              <button type="button" className="btn btn-sm" onClick={() => handleNameEdit('')}>
                Absent (&quot;&quot;)
              </button>
              <button type="button" className="btn btn-sm" onClick={() => handleNameEdit('LabSensor')}>
                Match (&quot;LabSensor&quot;)
              </button>
              <button type="button" className="btn btn-sm" onClick={() => handleNameEdit('WrongSensor')}>
                Different (&quot;WrongSensor&quot;)
              </button>
              <button type="button" className="btn btn-sm" onClick={() => handleNameEdit('A'.repeat(28))}>
                Oversized (28 chars)
              </button>
            </div>
            <p style={{ margin: '10px 0 0', fontSize: '0.84rem', color: 'var(--ink-secondary)' }}>
              Size breakdown: 3 bytes Flags (<code className="mono">02 01 06</code>)
              {inspection.nameBytesLength > 0
                ? ` + 2 bytes Name header (Len + 09) + ${inspection.nameBytesLength} UTF-8 name bytes = ${inspection.totalBytes} / ${LEGACY_PRIMARY_ADV_MAX_BYTES} bytes`
                : ` = 3 / ${LEGACY_PRIMARY_ADV_MAX_BYTES} bytes (no 0x09 field)`}
            </p>
          </div>

          <div className="instrument-panel">
            <div className="instrument-header">
              <span>Simulator prediction · {inspection.totalBytes} / 31 bytes</span>
              <span
                data-testid="sim-finding-code"
                className={`pill ${inspection.outcome === 'PASS' ? 'pill-dark-pass' : 'pill-dark-fail'}`}
              >
                {inspection.outcome} · {inspection.findingCode}
              </span>
            </div>

            <div className="mono" data-testid="sim-hex-output" style={{ marginBottom: 10, fontSize: '0.9rem' }}>
              {inspection.spacedHex}
            </div>

            <PacketByteGrid inspection={inspection} expectedName={scenario.expectedName} testIdPrefix="sim" />

            {inspection.oversized && (
              <div className="missing-marker" data-testid="sim-oversized-warning" style={{ marginTop: 10 }}>
                {inspection.explanation}
              </div>
            )}

            {!inspection.oversized && (
              <div className="finding-banner">
                <strong>{inspection.explanation}</strong>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
