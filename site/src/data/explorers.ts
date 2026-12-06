export const SIGNET_EXPLORER_TX_BASE = 'https://signet.tachibtcscan.com/tx/';
export const SEPOLIA_EXPLORER_TX_BASE = 'https://sepolia.etherscan.io/tx/';

/** Normalize a Signet transaction hash (64 hex chars without 0x prefix) and return its explorer URL. */
export function normalizeSignetTxHash(hash: string): string {
  return hash.trim().replace(/^0x/i, '').toLowerCase();
}

/** Return the Tachi Signet Explorer transaction URL for a transaction hash. */
export function signetTxUrl(hash: string): string {
  return `${SIGNET_EXPLORER_TX_BASE}${normalizeSignetTxHash(hash)}`;
}

/** Return the Sepolia Etherscan transaction URL for a 0x-prefixed transaction hash. */
export function sepoliaTxUrl(hash: string): string {
  const clean = hash.trim().toLowerCase();
  const prefixed = clean.startsWith('0x') ? clean : `0x${clean}`;
  return `${SEPOLIA_EXPLORER_TX_BASE}${prefixed}`;
}

/** Return the explorer URL for a given network and transaction hash. */
export function txExplorerUrl(network: 'tachi-signet-1' | 'sepolia', hash: string): string {
  return network === 'sepolia' ? sepoliaTxUrl(hash) : signetTxUrl(hash);
}

/** Format a long hash for compact inline display while preserving full copy/link targets. */
export function shortHash(hash: string, head = 10, tail = 8): string {
  const trimmed = hash.trim();
  if (trimmed.length <= head + tail + 1) return trimmed;
  return `${trimmed.slice(0, head)}…${trimmed.slice(-tail)}`;
}
