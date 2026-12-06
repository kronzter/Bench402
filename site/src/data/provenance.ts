import type { RecordedObservation } from './types.ts';

/**
 * Verifies provenance joins on a recorded observation:
 * - Hardware-only observations may omit payment metadata.
 * - Paid observations must match jobId, image digest (when flashed), on-chain runId, and sessionId
 *   across quote, reservation, settlement/refund, and bench record.
 */
export function validateProvenanceJoin(obs: RecordedObservation): void {
  if (!obs.sourcePath.trim()) {
    throw new Error(`Recorded observation ${obs.id} is missing sourcePath`);
  }
  if (!obs.testedRevision.trim()) {
    throw new Error(`Recorded observation ${obs.id} is missing testedRevision`);
  }
  if (!obs.captureTime.trim()) {
    throw new Error(`Recorded observation ${obs.id} is missing captureTime`);
  }

  const p = obs.payment;
  if (!p) {
    if (obs.environment.includes('LIVE_TESTNET')) {
      throw new Error(`Observation ${obs.id} claims LIVE_TESTNET without payment provenance`);
    }
    return;
  }

  if (
    p.jobId !== obs.record.jobId ||
    p.quoteJobId !== obs.record.jobId ||
    p.settlementJobId !== obs.record.jobId
  ) {
    throw new Error(
      `Provenance jobId mismatch in ${obs.id}: record=${obs.record.jobId}, payment=${p.jobId}, quote=${p.quoteJobId}, settlement=${p.settlementJobId}`,
    );
  }

  if (
    p.sessionId !== p.quoteSessionId ||
    p.sessionId !== p.reservationSessionId
  ) {
    throw new Error(
      `Provenance sessionId mismatch in ${obs.id}: session=${p.sessionId}, quote=${p.quoteSessionId}, reservation=${p.reservationSessionId}`,
    );
  }

  if (p.runId !== p.reservationRunId || p.runId !== p.settlementRunId) {
    throw new Error(
      `Provenance runId mismatch in ${obs.id}: runId=${p.runId}, reservation=${p.reservationRunId}, settlement=${p.settlementRunId}`,
    );
  }

  if (
    obs.record.flashedSha256 &&
    obs.record.flashedSha256.toLowerCase() !== p.admittedSha256.toLowerCase()
  ) {
    throw new Error(
      `Provenance image digest mismatch in ${obs.id}: flashed=${obs.record.flashedSha256}, admitted=${p.admittedSha256}`,
    );
  }

  if (
    obs.build &&
    obs.record.flashedSha256 &&
    obs.build.imageSha256.toLowerCase() !== obs.record.flashedSha256.toLowerCase()
  ) {
    throw new Error(
      `Provenance build digest mismatch in ${obs.id}: build=${obs.build.imageSha256}, flashed=${obs.record.flashedSha256}`,
    );
  }
}
