import type { RefObject } from 'react';
import type { BenchIdentityMetadata, RecordedObservation } from '../data/types.ts';
import { BoardDiagram } from './BoardDiagram.tsx';

interface HeroSectionProps {
  identity: BenchIdentityMetadata;
  paidFailObservation: RecordedObservation;
  onTrySimulator: () => void;
  onInspectRecorded: () => void;
  onOpenDemoModal: () => void;
  demoButtonRef?: RefObject<HTMLButtonElement | null>;
}

export function HeroSection({
  identity,
  paidFailObservation,
  onTrySimulator,
  onInspectRecorded,
  onOpenDemoModal,
  demoButtonRef,
}: HeroSectionProps) {
  const firstPacketHex = paidFailObservation.record.capture?.primaryPackets[0]?.payloadHex ?? '020106';
  const bytePairs = firstPacketHex.match(/.{1,2}/g) ?? ['02', '01', '06'];
  const byteTags = ['Len 2', 'Flags', '0x06'];

  return (
    <section className="hero" aria-labelledby="hero-heading">
      <div className="container">
        <p className="hero-eyebrow">
          Physical BLE Verification · {identity.ensName} · {identity.signetNetwork}
        </p>

        <div className="hero-grid">
          <div>
            <h1 id="hero-heading" className="hero-title">
              The chip says it&apos;s fine. The air disagrees.
            </h1>
            <p className="hero-subtitle">
              Coding agents can write firmware. HIL402 lets them pay a real lab to measure what their code does.
            </p>

            <div className="cta-row">
              <button type="button" className="btn btn-primary" onClick={onTrySimulator}>
                Try the simulator
              </button>
              <a className="btn" href="#bring-your-own-agent">
                Bring your own agent
              </a>
              <button ref={demoButtonRef} type="button" className="btn" onClick={onOpenDemoModal}>
                Watch the demo
              </button>
            </div>

            <div className="instrument-split" aria-label="Board A UART claim compared with Board B primary RF capture">
              <div className="instrument-panel">
                <div className="instrument-header">
                  <span>What the chip said · Board A UART</span>
                  <span className="pill pill-dark-pass">Self-report OK</span>
                </div>
                <pre className="uart-box">
                  {`bench402 demo addr=${identity.dutAddress} name=${identity.expectedName}\nadvertising started`}
                </pre>
              </div>

              <div className="instrument-panel">
                <div className="instrument-header">
                  <span>What the air contained · Board B RF</span>
                  <span className="pill pill-dark-fail">FAIL · ADV_NAME_MISSING</span>
                </div>
                <div className="bytes-strip" data-testid="hero-captured-bytes" aria-label="Captured primary payload bytes">
                  {bytePairs.map((byte, idx) => (
                    <span className="byte-chip" key={`${byte}-${idx}`}>
                      <span className="byte-hex">{byte.toUpperCase()}</span>
                      <span className="byte-tag">{byteTags[idx] ?? `B${idx}`}</span>
                    </span>
                  ))}
                </div>
                <div className="missing-marker" data-testid="hero-missing-name-marker">
                  Outside captured bytes: Complete Local Name (0x09) missing — expected &quot;{identity.expectedName}&quot;
                </div>
                <div className="finding-banner">
                  <strong>Flags present. Device name missing.</strong>
                </div>
              </div>
            </div>

            <div className="first-frame-strip" data-testid="first-frame-recorded-summary">
              <div>
                <span className="pill pill-fail" style={{ marginRight: 8 }}>
                  Recorded run · {paidFailObservation.environment}
                </span>
                <strong>{paidFailObservation.record.jobId}</strong>
                <span style={{ color: 'var(--ink-secondary)', marginLeft: 8, fontSize: '0.9rem' }}>
                  Session {paidFailObservation.payment?.sessionId} · Run {paidFailObservation.payment?.runId} ·{' '}
                  {paidFailObservation.captureTime} · Settled 0.02 TestUSD
                </span>
              </div>
              <button type="button" className="btn btn-sm" onClick={onInspectRecorded}>
                Inspect Recorded run
              </button>
            </div>
          </div>

          <BoardDiagram identity={identity} />
        </div>
      </div>
    </section>
  );
}
