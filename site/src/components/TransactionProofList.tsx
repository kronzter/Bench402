import { shortHash } from '../data/explorers.ts';
import type { OnChainTransactionProof } from '../data/types.ts';
import { CopyValue } from './CopyValue.tsx';

interface TransactionProofListProps {
  transactions: OnChainTransactionProof[];
  testIdPrefix?: string;
}

export function TransactionProofList({
  transactions,
  testIdPrefix = 'tx-proof',
}: TransactionProofListProps) {
  if (!transactions.length) return null;

  return (
    <div className="tx-proof-list" data-testid={testIdPrefix}>
      {transactions.map((tx) => {
        const networkLabel = tx.network === 'sepolia' ? 'Sepolia' : 'Tachi Signet';
        const explorerLabel =
          tx.network === 'sepolia' ? 'View on Sepolia Etherscan ↗' : 'View on Signet Explorer ↗';

        return (
          <article className="tx-proof-card" key={`${tx.stage}-${tx.hash}`}>
            <div className="tx-proof-head">
              <div className="tx-proof-title">
                <span className="pill">{tx.stage}</span>
                <strong>{tx.label}</strong>
              </div>
              <div className="tx-proof-badges">
                <span className={`pill ${tx.status === 1 ? 'pill-pass' : 'pill-warn'}`}>
                  {networkLabel} · Block #{tx.blockHeight} · {tx.state} (status {tx.status})
                </span>
                <a
                  className="btn btn-sm tx-explorer-link"
                  href={tx.explorerUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {explorerLabel}
                </a>
              </div>
            </div>

            <div className="tx-proof-hash">
              <span className="kv-label">Transaction hash</span>
              <CopyValue label={`${tx.stage} tx ${shortHash(tx.hash)}`} value={tx.hash} />
            </div>

            <div className="tx-meta-row">
              {tx.contract && (
                <span>
                  <span className="tx-meta-key">Contract:</span>{' '}
                  <code className="mono">{shortHash(tx.contract, 10, 6)}</code>
                </span>
              )}
              {tx.sender && (
                <span>
                  <span className="tx-meta-key">Sender:</span>{' '}
                  <code className="mono">{shortHash(tx.sender, 10, 6)}</code>
                </span>
              )}
              {tx.gasUsed && (
                <span>
                  <span className="tx-meta-key">Gas used:</span>{' '}
                  <code className="mono">{tx.gasUsed}</code>
                </span>
              )}
              {tx.feeSats && (
                <span>
                  <span className="tx-meta-key">Fee:</span>{' '}
                  <code className="mono">{tx.feeSats} sats</code>
                </span>
              )}
              {tx.refundVtxoId && (
                <span>
                  <span className="tx-meta-key">Change VTXO:</span>{' '}
                  <code className="mono">{shortHash(tx.refundVtxoId, 10, 6)}</code>
                </span>
              )}
            </div>

            {tx.events.length > 0 && (
              <div className="tx-events">
                {tx.events.map((ev) => (
                  <div className="tx-event-chip" key={`${tx.hash}-ev-${ev.logIndex}`}>
                    <strong>{ev.eventName}</strong>
                    <code className="mono">
                      {Object.entries(ev.args)
                        .map(([k, v]) => `${k}=${String(v)}`)
                        .join(' · ')}
                    </code>
                  </div>
                ))}
              </div>
            )}

            {tx.logs.length > 0 && (
              <details className="tx-raw-logs">
                <summary>
                  Raw receipt logs ({tx.logs.length} {tx.logs.length === 1 ? 'entry' : 'entries'})
                </summary>
                <pre className="uart-box">{JSON.stringify(tx.logs, null, 2)}</pre>
              </details>
            )}
          </article>
        );
      })}
    </div>
  );
}
