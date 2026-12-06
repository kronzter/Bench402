import { useState } from 'react';

interface CopyValueProps {
  label: string;
  value: string;
  hidePreview?: boolean;
}

export function CopyValue({ label, value, hidePreview = false }: CopyValueProps) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'fallback'>('idle');

  async function handleCopy() {
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
        throw new Error('Clipboard API unavailable');
      }
      await navigator.clipboard.writeText(value);
      setStatus('copied');
      window.setTimeout(() => setStatus((cur) => (cur === 'copied' ? 'idle' : cur)), 2000);
    } catch {
      setStatus('fallback');
    }
  }

  return (
    <div className="copy-wrap">
      {!hidePreview && <code className="mono">{value}</code>}
      <button
        type="button"
        className="btn btn-sm"
        aria-label={`Copy ${label}`}
        onClick={handleCopy}
      >
        {status === 'copied' ? 'Copied' : `Copy ${label}`}
      </button>
      {status === 'fallback' && (
        <div className="copy-fallback" role="region" aria-label={`${label} copy fallback`}>
          <span>Clipboard unavailable — select text below to copy:</span>
          <input
            type="text"
            readOnly
            value={value}
            aria-label={`${label} selectable text`}
            onFocus={(e) => e.currentTarget.select()}
          />
        </div>
      )}
    </div>
  );
}
