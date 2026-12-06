import { signetTxUrl } from '../data/explorers.ts';
import type { RecordedObservation } from '../data/types.ts';
import { CopyValue } from './CopyValue.tsx';
import { TransactionProofList } from './TransactionProofList.tsx';

interface EvidenceDisclosureProps {
  observation: RecordedObservation;
}

export function EvidenceDisclosure({ observation }: EvidenceDisclosureProps) {
  const { record, payment, build } = observation;
  const firstPacket = record.capture?.primaryPackets[0];
  const txProofs = payment?.transactions ?? [];
  const reserveExplorerUrl = payment
    ? (payment.reserveExplorerUrl ?? signetTxUrl(payment.reserveTx))
    : undefined;
  const terminalExplorerUrl = payment
    ? (payment.explorerUrl ?? signetTxUrl(payment.terminalTx))
    : undefined;

  return (
    <details className="disclosure">
      <summary>
        Evidence, transaction proofs &amp; provenance ({observation.sourcePath}
        {txProofs.length > 0 ? ` · ${txProofs.length} on-chain tx proofs` : ''} · rev{' '}
        {observation.testedRevision})
      </summary>
      <div className="disclosure-body">
        <div className="kv-grid">
          <div className="kv-item">
            <div className="kv-label">Environment</div>
            <strong>{observation.environment}</strong>
            {observation.isPreparedRepair && (
              <div style={{ marginTop: 4 }}>
                <span className="pill pill-warn">Prepared repair</span>
              </div>
            )}
          </div>

          <div className="kv-item">
            <div className="kv-label">Capture time</div>
            <span className="mono">{observation.captureTime}</span>
          </div>

          <div className="kv-item">
            <div className="kv-label">Job ID</div>
            <CopyValue label={`Job ID ${record.jobId}`} value={record.jobId} />
          </div>

          {payment && (
            <div className="kv-item">
              <div className="kv-label">On-chain session / run</div>
              <span className="mono">
                Session {payment.sessionId} · Run {payment.runId} ({payment.amountAtomic} atomic{' '}
                {payment.tokenSymbol})
              </span>
            </div>
          )}

          {record.flashedSha256 && (
            <div className="kv-item">
              <div className="kv-label">Flashed image SHA-256</div>
              <CopyValue label={`Image SHA-256 ${record.jobId}`} value={record.flashedSha256} />
            </div>
          )}

          {firstPacket && (
            <div className="kv-item">
              <div className="kv-label">
                Captured primary packet ({record.capture?.primaryPackets.length} total)
              </div>
              <span className="mono">{firstPacket.payloadHex}</span>
            </div>
          )}

          {build && (
            <div className="kv-item">
              <div className="kv-label">Build admission base &amp; diff SHA-256</div>
              <div className="mono" style={{ fontSize: '0.78rem' }}>
                base {build.baseCommit.slice(0, 12)}… · diff {build.diffSha256.slice(0, 16)}…
              </div>
            </div>
          )}

          {payment && (
            <>
              <div className="kv-item">
                <div className="kv-label">Quote hash</div>
                <CopyValue label={`Quote hash ${record.jobId}`} value={payment.quoteHash} />
              </div>

              <div className="kv-item">
                <div className="kv-label">
                  {payment.terminalKind === 'refund'
                    ? 'Anchored reasonHash (on-chain)'
                    : 'Anchored evidenceHash (on-chain)'}
                </div>
                <CopyValue label={`Digest hash ${record.jobId}`} value={payment.digestHash} />
              </div>

              {payment.guardContract && (
                <div className="kv-item">
                  <div className="kv-label">SessionGuard contract (Tachi Signet)</div>
                  <CopyValue label={`Guard ${record.jobId}`} value={payment.guardContract} />
                </div>
              )}

              {payment.payeeAddress && (
                <div className="kv-item">
                  <div className="kv-label">Lab payee address</div>
                  <CopyValue label={`Payee ${record.jobId}`} value={payment.payeeAddress} />
                </div>
              )}
            </>
          )}
        </div>

        {payment && txProofs.length > 0 ? (
          <div style={{ marginTop: 16 }}>
            <div className="kv-label">On-chain transaction proofs (Tachi Signet)</div>
            <TransactionProofList
              transactions={txProofs}
              testIdPrefix={`tx-proof-${observation.id}`}
            />
          </div>
        ) : (
          payment && (
            <div className="kv-grid">
              <div className="kv-item">
                <div className="kv-label">Reserve transaction</div>
                <CopyValue label={`Reserve tx ${record.jobId}`} value={payment.reserveTx} />
                {reserveExplorerUrl && (
                  <div style={{ marginTop: 4 }}>
                    <a href={reserveExplorerUrl} target="_blank" rel="noreferrer">
                      View reserve on Signet Explorer ↗
                    </a>
                  </div>
                )}
              </div>
              <div className="kv-item">
                <div className="kv-label">
                  Terminal {payment.terminalKind} ({payment.terminalState})
                </div>
                <CopyValue label={`Terminal tx ${record.jobId}`} value={payment.terminalTx} />
                {terminalExplorerUrl && (
                  <div style={{ marginTop: 4 }}>
                    <a href={terminalExplorerUrl} target="_blank" rel="noreferrer">
                      View {payment.terminalKind} on Signet Explorer ↗
                    </a>
                  </div>
                )}
              </div>
            </div>
          )
        )}
      </div>
    </details>
  );
}
