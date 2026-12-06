import { normalizeSignetTxHash, txExplorerUrl } from './explorers.ts';
import type {
  BenchChainProofs,
  JoinedPaidReplay,
  OnChainTransactionProof,
  RecordedObservation,
} from './types.ts';

/** Verifies an individual on-chain transaction proof and its testnet explorer URL. */
export function validateTransactionProof(tx: OnChainTransactionProof, context: string): void {
  if (!tx.hash.trim()) {
    throw new Error(`Transaction proof ${context} (${tx.stage}) is missing hash`);
  }
  const expectedUrl = txExplorerUrl(tx.network, tx.hash);
  if (tx.explorerUrl !== expectedUrl) {
    throw new Error(
      `Transaction proof ${context} (${tx.stage}) explorerUrl mismatch: expected ${expectedUrl}, got ${tx.explorerUrl}`,
    );
  }
  if ((tx.state === 'committed' || tx.state === 'success') && tx.status !== 1) {
    throw new Error(
      `Transaction proof ${context} (${tx.stage}) has committed/success state with status=${tx.status}`,
    );
  }
  const height = Number(tx.blockHeight);
  if (!Number.isInteger(height) || height <= 0) {
    throw new Error(
      `Transaction proof ${context} (${tx.stage}) has invalid blockHeight=${tx.blockHeight}`,
    );
  }
}

/**
 * Verifies provenance joins on a recorded observation:
 * - Hardware-only observations may omit payment metadata.
 * - Paid observations must match jobId, image digest (when flashed), on-chain runId, and sessionId
 *   across quote, reservation, settlement/refund, transaction proofs, and bench record.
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

  if (p.transactions && p.transactions.length > 0) {
    for (const tx of p.transactions) {
      validateTransactionProof(tx, obs.id);
    }
    const reserveTxProof = p.transactions.find((t) => t.stage === 'reserve');
    const terminalStage = p.terminalKind === 'refund' ? 'refund' : 'settle';
    const terminalTxProof = p.transactions.find((t) => t.stage === terminalStage);
    if (!reserveTxProof || normalizeSignetTxHash(reserveTxProof.hash) !== normalizeSignetTxHash(p.reserveTx)) {
      throw new Error(`Provenance reserve transaction proof mismatch in ${obs.id}`);
    }
    if (!terminalTxProof || normalizeSignetTxHash(terminalTxProof.hash) !== normalizeSignetTxHash(p.terminalTx)) {
      throw new Error(`Provenance terminal transaction proof mismatch in ${obs.id}`);
    }
    const reservedEvent = reserveTxProof.events.find((e) => e.eventName === 'RunReserved');
    if (
      reservedEvent &&
      (String(reservedEvent.args.runId) !== p.runId ||
        String(reservedEvent.args.sessionId) !== p.sessionId ||
        String(reservedEvent.args.quoteHash).toLowerCase() !== p.quoteHash.toLowerCase())
    ) {
      throw new Error(`Provenance RunReserved event args mismatch in ${obs.id}`);
    }
    const terminalEventName = p.terminalKind === 'refund' ? 'RunRefunded' : 'RunSettled';
    const terminalEvent = terminalTxProof.events.find((e) => e.eventName === terminalEventName);
    const eventDigest = terminalEvent
      ? String(p.terminalKind === 'refund' ? terminalEvent.args.reasonHash : terminalEvent.args.evidenceHash)
      : undefined;
    if (
      terminalEvent &&
      (String(terminalEvent.args.runId) !== p.runId ||
        (eventDigest && eventDigest.toLowerCase() !== p.digestHash.toLowerCase()))
    ) {
      throw new Error(`Provenance ${terminalEventName} event args mismatch in ${obs.id}`);
    }
  }
}

/**
 * Verifies a complete single-session joined paid replay:
 * - Both observations are valid settled LIVE_HARDWARE + LIVE_TESTNET runs in the same session.
 * - FAIL (ADV_NAME_MISSING) and agent-authored PASS (ADV_NAME_MATCH) have distinct jobs, runs, and digests.
 * - Rejects cross-session pairs, substituted digests, prepared repairs presented as agent edits,
 *   cap simulation mismatches, and physical count mismatches.
 */
export function validateJoinedPaidReplay(replay: JoinedPaidReplay): void {
  const { fail, pass, capProof, physicalCount } = replay;
  validateProvenanceJoin(fail);
  validateProvenanceJoin(pass);

  if (
    fail.environment !== 'LIVE_HARDWARE + LIVE_TESTNET' ||
    pass.environment !== 'LIVE_HARDWARE + LIVE_TESTNET' ||
    !fail.payment ||
    !pass.payment
  ) {
    throw new Error('Joined paid replay requires LIVE_HARDWARE + LIVE_TESTNET payment provenance on both runs');
  }
  if (
    fail.payment.terminalKind !== 'settlement' ||
    fail.payment.terminalState !== 'committed' ||
    pass.payment.terminalKind !== 'settlement' ||
    pass.payment.terminalState !== 'committed'
  ) {
    throw new Error('Joined paid replay requires committed settlements for both FAIL and PASS runs');
  }
  if (fail.record.outcome !== 'FAIL' || fail.record.finding.code !== 'ADV_NAME_MISSING') {
    throw new Error(`Joined replay baseline must be FAIL / ADV_NAME_MISSING, got ${fail.record.outcome} / ${fail.record.finding.code}`);
  }
  if (pass.record.outcome !== 'PASS' || pass.record.finding.code !== 'ADV_NAME_MATCH') {
    throw new Error(`Joined replay repair must be PASS / ADV_NAME_MATCH, got ${pass.record.outcome} / ${pass.record.finding.code}`);
  }
  if (fail.payment.sessionId !== pass.payment.sessionId) {
    throw new Error(
      `Rejected cross-session pair: FAIL session ${fail.payment.sessionId} != PASS session ${pass.payment.sessionId}`,
    );
  }
  if (fail.payment.runId === pass.payment.runId || fail.record.jobId === pass.record.jobId) {
    throw new Error('Joined paid replay requires two distinct runs and job IDs');
  }

  const failDigest = fail.record.flashedSha256?.toLowerCase();
  const passDigest = pass.record.flashedSha256?.toLowerCase();
  if (!failDigest || !passDigest || failDigest === passDigest) {
    throw new Error('Joined paid replay requires distinct flashed image digests between FAIL and PASS');
  }

  if (fail.isPreparedRepair || pass.isPreparedRepair) {
    throw new Error('Rejected prepared repair presented as an agent-authored paid replay');
  }
  if (!pass.build || !pass.build.patchText?.trim() || !pass.build.diffSha256.trim()) {
    throw new Error('Joined paid replay PASS observation is missing agent-authored diff metadata');
  }
  if (
    pass.build.imageSha256.toLowerCase() !== passDigest ||
    pass.build.imageSha256.toLowerCase() !== pass.payment.admittedSha256.toLowerCase()
  ) {
    throw new Error(
      `Joined replay digest mismatch: build=${pass.build.imageSha256}, flashed=${passDigest}, admitted=${pass.payment.admittedSha256}`,
    );
  }
  if (
    replay.preparedPatchTexts?.some((p) => p.trim() === pass.build!.patchText!.trim()) ||
    replay.preparedImageDigests?.some((d) => d.toLowerCase() === passDigest)
  ) {
    throw new Error('Rejected prepared repair presented as an agent edit');
  }

  if (
    fail.record.recipe !== 'ble.adv' ||
    pass.record.recipe !== 'ble.adv' ||
    fail.record.expectedName !== pass.record.expectedName ||
    JSON.stringify(fail.record.boards) !== JSON.stringify(pass.record.boards)
  ) {
    throw new Error('Joined paid replay requires matching recipe, expectedName, and board identities');
  }

  if (
    capProof.sessionId !== fail.payment.sessionId ||
    capProof.simulationOnly !== true ||
    capProof.revertName !== 'RunCapExceeded' ||
    capProof.revertData.toLowerCase() !== '0xcd270357' ||
    capProof.runCount !== 2 ||
    capProof.remainingAtomic !== '20000'
  ) {
    throw new Error('Joined replay cap simulation proof does not match the two-run session');
  }

  const countDigests = physicalCount.digests.map((d) => d.toLowerCase());
  if (
    physicalCount.count !== 2 ||
    physicalCount.jobIds[0] !== fail.record.jobId ||
    physicalCount.jobIds[1] !== pass.record.jobId ||
    countDigests[0] !== failDigest ||
    countDigests[1] !== passDigest
  ) {
    throw new Error('Joined replay physical execution count does not match FAIL + PASS jobs and digests');
  }
}

/** Verifies infrastructure, Session 7 close/cap, and M5 timeout drill transaction proofs. */
export function validateChainProofs(chainProofs: BenchChainProofs): void {
  if (chainProofs.infrastructure.length === 0) {
    throw new Error('chainProofs.infrastructure must include at least one transaction proof');
  }
  for (const tx of chainProofs.infrastructure) {
    validateTransactionProof(tx, `infrastructure:${tx.label}`);
  }
  validateTransactionProof(chainProofs.session7Close.transaction, 'session7Close');
  if (chainProofs.timeoutDrill.transactions.length === 0) {
    throw new Error('chainProofs.timeoutDrill must include transaction proofs');
  }
  for (const tx of chainProofs.timeoutDrill.transactions) {
    validateTransactionProof(tx, `timeoutDrill:${tx.stage}`);
  }
  const timeoutTx = chainProofs.timeoutDrill.transactions.find((t) => t.stage === 'claimTimeout');
  const timeoutEvent = timeoutTx?.events.find((e) => e.eventName === 'RunTimedOut');
  if (!timeoutTx || !timeoutEvent || String(timeoutEvent.args.runId) !== chainProofs.timeoutDrill.runId) {
    throw new Error('timeoutDrill is missing matching RunTimedOut transaction proof');
  }
}
