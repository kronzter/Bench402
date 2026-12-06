import { useState } from 'react';
import { shortHash, signetTxUrl } from '../data/explorers.ts';
import type { BenchChainProofs, RecordedObservation } from '../data/types.ts';
import { decodePrimaryAdvHex } from '../sim/bleAdv.ts';
import { EvidenceDisclosure } from './EvidenceDisclosure.tsx';
import { PacketByteGrid } from './PacketByteGrid.tsx';
import { TransactionProofList } from './TransactionProofList.tsx';

interface RecordedRunPanelProps {
  observations: RecordedObservation[];
  paidReplayComplete: boolean;
  paidReplayNotice: string;
  chainProofs?: BenchChainProofs;
  onAnnounce?: (msg: string) => void;
}

export function RecordedRunPanel({
  observations,
  paidReplayComplete,
  paidReplayNotice,
  chainProofs,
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
                <div className="tx-links-row" aria-label="On-chain transaction links">
                  {active.payment.openSessionExplorerUrl && active.payment.openSessionTx && (
                    <a
                      className="btn btn-sm tx-explorer-link"
                      href={active.payment.openSessionExplorerUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open Session ({shortHash(active.payment.openSessionTx, 8, 6)}) on Signet Explorer ↗
                    </a>
                  )}
                  <a
                    className="btn btn-sm tx-explorer-link"
                    href={active.payment.reserveExplorerUrl ?? signetTxUrl(active.payment.reserveTx)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Reserve ({shortHash(active.payment.reserveTx, 8, 6)}) on Signet Explorer ↗
                  </a>
                  <a
                    className="btn btn-sm tx-explorer-link"
                    href={active.payment.explorerUrl ?? signetTxUrl(active.payment.terminalTx)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {active.payment.terminalKind === 'settlement' ? 'Settle' : 'Refund'} (
                    {shortHash(active.payment.terminalTx, 8, 6)}) on Signet Explorer ↗
                  </a>
                  {active.payment.closeSessionExplorerUrl && active.payment.closeSessionTx && (
                    <a
                      className="btn btn-sm tx-explorer-link"
                      href={active.payment.closeSessionExplorerUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Close Session ({shortHash(active.payment.closeSessionTx, 8, 6)}) on Signet Explorer ↗
                    </a>
                  )}
                </div>
                <div className="mono" style={{ fontSize: '0.76rem', color: 'var(--ink-muted)', marginTop: 6 }}>
                  {active.payment.terminalKind === 'refund' ? 'reasonHash' : 'evidenceHash'}:{' '}
                  {shortHash(active.payment.digestHash, 12, 8)}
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

      {chainProofs && (
        <div className="card" style={{ marginTop: 16 }}>
          <div className="section-header" style={{ marginBottom: 12 }}>
            <div>
              <span className="pill pill-sim">On-chain transaction proofs</span>
              <h3 style={{ margin: '6px 0 2px' }}>Escrow lifecycle, timeout &amp; contract proofs</h3>
              <p style={{ margin: 0, color: 'var(--ink-secondary)', fontSize: '0.9rem' }}>
                Every seller-agent and escrow transaction from ENS discovery, contract deploys, Session 7 cap/close, and Session 8 lease-timeout drill, linked directly to Sepolia Etherscan and Tachi Signet Explorer.
              </p>
            </div>
          </div>

          <details className="disclosure" open>
            <summary>
              Session 7 Cap Simulation &amp; Close ({chainProofs.session7Close.sourcePath})
            </summary>
            <div className="disclosure-body">
              <div className="kv-grid" style={{ marginBottom: 12 }}>
                <div className="kv-item">
                  <div className="kv-label">3rd purchase check (simulationOnly · zero broadcast)</div>
                  <strong>
                    {chainProofs.session7CapSimulation.revertName} ({chainProofs.session7CapSimulation.revertData})
                  </strong>
                  <div className="mono" style={{ fontSize: '0.78rem', color: 'var(--ink-secondary)', marginTop: 4 }}>
                    Session {chainProofs.session7CapSimulation.sessionId} · runCount{' '}
                    {chainProofs.session7CapSimulation.runCount} · remaining{' '}
                    {chainProofs.session7CapSimulation.remainingAtomic} atomic TestUSD
                    {chainProofs.session7CapSimulation.blockHeight
                      ? ` · block #${chainProofs.session7CapSimulation.blockHeight}`
                      : ''}
                  </div>
                </div>
                <div className="kv-item">
                  <div className="kv-label">Session 7 close return</div>
                  <strong>
                    Returned {chainProofs.session7Close.returnedAmountAtomic} atomic TestUSD to sponsor
                  </strong>
                  <div style={{ marginTop: 6 }}>
                    <a
                      className="btn btn-sm tx-explorer-link"
                      href={chainProofs.session7Close.transaction.explorerUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      View closeSession(7) on Signet Explorer ↗
                    </a>
                  </div>
                </div>
              </div>
              <TransactionProofList
                transactions={[chainProofs.session7Close.transaction]}
                testIdPrefix="tx-proof-s7-close"
              />
            </div>
          </details>

          <details className="disclosure">
            <summary>
              M5 Lease-Timeout Drill · Session {chainProofs.timeoutDrill.sessionId}, Run{' '}
              {chainProofs.timeoutDrill.runId} ({chainProofs.timeoutDrill.transactions.length} Signet tx proofs ·{' '}
              {chainProofs.timeoutDrill.sourcePath})
            </summary>
            <div className="disclosure-body">
              <div className="kv-grid" style={{ marginBottom: 12 }}>
                <div className="kv-item">
                  <div className="kv-label">Pre-expiry claimTimeout refusal</div>
                  <code className="mono">{chainProofs.timeoutDrill.preExpiryRefusals.claimTimeoutBeforeDeadline}</code>
                </div>
                <div className="kv-item">
                  <div className="kv-label">Live-reservation closeSession refusal</div>
                  <code className="mono">
                    {chainProofs.timeoutDrill.preExpiryRefusals.closeSessionWithLiveReservation}
                  </code>
                </div>
              </div>
              <TransactionProofList
                transactions={chainProofs.timeoutDrill.transactions}
                testIdPrefix="tx-proof-timeout-drill"
              />
            </div>
          </details>

          <details className="disclosure">
            <summary>
              ENSv2 Discovery &amp; Contract Deploy Proofs ({chainProofs.infrastructure.length} on-chain tx proofs)
            </summary>
            <div className="disclosure-body">
              <TransactionProofList
                transactions={chainProofs.infrastructure}
                testIdPrefix="tx-proof-infra"
              />
            </div>
          </details>
        </div>
      )}
    </div>
  );
}
