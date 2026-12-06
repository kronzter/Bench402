import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import {
  validateChainProofs,
  validateJoinedPaidReplay,
  validateProvenanceJoin,
} from '../src/data/provenance.ts';
import { sepoliaTxUrl, signetTxUrl } from '../src/data/explorers.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SITE_ROOT = resolve(__dirname, '..');
const REPO_ROOT = resolve(SITE_ROOT, '..');

function readJson(relPath) {
  return JSON.parse(readFileSync(resolve(REPO_ROOT, relPath), 'utf8'));
}

function readText(relPath) {
  return readFileSync(resolve(REPO_ROOT, relPath), 'utf8');
}

const schema = readJson('schema/bench-v1.schema.json');
const ajv = new Ajv2020({ strict: true, strictTypes: false, allErrors: true });
addFormats(ajv);
const validateSchema = ajv.compile(schema);

function assertValidBenchRecord(record, label) {
  if (!validateSchema(record)) {
    throw new Error(`Schema validation failed for ${label}: ${JSON.stringify(validateSchema.errors, null, 2)}`);
  }
}

function normalizeLogs(logs = []) {
  return logs.map((l) => ({
    logIndex: l.log_index ?? l.logIndex ?? 0,
    address: l.address,
    topics: l.topics ?? [],
    data: l.data ?? '0x',
  }));
}

function normalizeEvents(events = []) {
  return events.map((e) => ({
    eventName: e.eventName,
    args: e.args ?? {},
    logIndex: e.logIndex ?? 0,
  }));
}

function normalizeTxProof(stage, label, rawTx, network = 'tachi-signet-1') {
  const receipt = rawTx.receipt ?? {};
  const hash = rawTx.hash ?? rawTx.publishTxHash ?? receipt.tx_hash;
  const explorerUrl =
    rawTx.explorer ?? (network === 'sepolia' ? sepoliaTxUrl(hash) : signetTxUrl(hash));
  const blockHeight = String(receipt.height ?? rawTx.height ?? rawTx.blockNumber ?? '');
  const status =
    typeof receipt.status === 'number'
      ? receipt.status
      : typeof rawTx.status === 'number'
        ? rawTx.status
        : rawTx.status === 'success'
          ? 1
          : 0;

  return {
    stage,
    label,
    network,
    hash,
    explorerUrl,
    contract: rawTx.contract ?? rawTx.resolver ?? receipt.to ?? receipt.contract_address ?? '',
    sender: rawTx.sender ?? rawTx.from ?? receipt.from ?? '',
    state: rawTx.state ?? (rawTx.status === 'success' ? 'success' : 'committed'),
    blockHeight,
    ...(receipt.block_time ?? rawTx.blockTime
      ? { blockTime: receipt.block_time ?? rawTx.blockTime }
      : {}),
    ...(typeof receipt.tx_index === 'number' ? { txIndex: receipt.tx_index } : {}),
    status,
    ...(receipt.gas_used ?? rawTx.gasUsed
      ? { gasUsed: String(receipt.gas_used ?? rawTx.gasUsed) }
      : {}),
    ...(receipt.fee_sats ?? rawTx.feeSats
      ? { feeSats: String(receipt.fee_sats ?? rawTx.feeSats) }
      : {}),
    ...(receipt.refund_sats ?? rawTx.refundSats
      ? { refundSats: String(receipt.refund_sats ?? rawTx.refundSats) }
      : {}),
    ...(receipt.refund_vtxo_id ? { refundVtxoId: receipt.refund_vtxo_id } : {}),
    ...(receipt.return_data ? { returnData: receipt.return_data } : {}),
    ...(rawTx.checkedAt ? { checkedAt: rawTx.checkedAt } : {}),
    events: normalizeEvents(rawTx.events),
    logs: normalizeLogs(receipt.logs),
  };
}

const TX_STAGE_LABELS = {
  openSession: 'Open Session (SessionOpened)',
  reserve: 'Reserve Run (RunReserved)',
  settle: 'Settle Run (RunSettled)',
  refund: 'Refund Run (RunRefunded)',
  claimTimeout: 'Claim Timeout (RunTimedOut)',
  closeSession: 'Close Session (SessionClosedEvent)',
};

function buildLifecycleTransactions(txs = {}) {
  const orderedStages = ['openSession', 'reserve', 'settle', 'refund', 'claimTimeout', 'closeSession'];
  const proofs = [];
  for (const stage of orderedStages) {
    if (txs[stage]) {
      proofs.push(normalizeTxProof(stage, TX_STAGE_LABELS[stage], txs[stage], 'tachi-signet-1'));
    }
  }
  return proofs;
}

function buildPaidObservation({ id, label, sourcePath, testedRevision, summary, drill }) {
  const pub = drill.publicRun;
  const rec = pub.record;
  assertValidBenchRecord(rec, sourcePath);

  const isRefund = pub.settlement.kind === 'refund';
  const reservationEvent = drill.txs?.reserve?.events?.find((e) => e.eventName === 'RunReserved')?.args;
  const settlementEvent = drill.txs?.[isRefund ? 'refund' : 'settle']?.events?.find(
    (e) => e.eventName === (isRefund ? 'RunRefunded' : 'RunSettled'),
  )?.args;
  const openEvent = drill.txs?.openSession?.events?.find((e) => e.eventName === 'SessionOpened')?.args;
  const transactions = buildLifecycleTransactions(drill.txs);
  const openTx = transactions.find((t) => t.stage === 'openSession');
  const closeTx = transactions.find((t) => t.stage === 'closeSession');

  const payment = {
    sessionId: String(drill.sessionId),
    runId: String(drill.runId),
    jobId: pub.jobId,
    admittedSha256: pub.quote.admittedSha256,
    amountAtomic: pub.quote.amount,
    tokenSymbol: 'TestUSD',
    quoteHash: pub.quote.quoteHash,
    reserveTx: pub.reservation.reserveTx,
    terminalKind: pub.settlement.kind,
    terminalState: pub.settlement.state,
    terminalTx: pub.settlement.txHash,
    digestHash: isRefund ? drill.reasonHash : drill.evidenceHash,
    explorerUrl: pub.settlement.explorer ?? signetTxUrl(pub.settlement.txHash),
    reserveExplorerUrl: drill.txs?.reserve?.explorer ?? signetTxUrl(pub.reservation.reserveTx),
    buyerAddress: pub.quote.buyer,
    payeeAddress: pub.quote.payee,
    guardContract: pub.quote.guard,
    ...(openTx ? { openSessionTx: openTx.hash, openSessionExplorerUrl: openTx.explorerUrl } : {}),
    ...(closeTx ? { closeSessionTx: closeTx.hash, closeSessionExplorerUrl: closeTx.explorerUrl } : {}),
    transactions,
    reservationSessionId: String(reservationEvent?.sessionId ?? pub.reservation.sessionId),
    reservationRunId: String(reservationEvent?.runId ?? pub.reservation.runId),
    settlementRunId: String(settlementEvent?.runId ?? pub.settlement.runId),
    settlementJobId: pub.settlement.jobId,
    quoteJobId: pub.quote.jobId,
    quoteSessionId: String(openEvent?.sessionId ?? pub.quote.sessionId),
  };

  if (
    payment.jobId !== rec.jobId ||
    payment.quoteJobId !== rec.jobId ||
    payment.settlementJobId !== rec.jobId ||
    payment.sessionId !== payment.quoteSessionId ||
    payment.sessionId !== payment.reservationSessionId ||
    payment.runId !== payment.reservationRunId ||
    payment.runId !== payment.settlementRunId ||
    (rec.flashedSha256 && rec.flashedSha256.toLowerCase() !== payment.admittedSha256.toLowerCase())
  ) {
    throw new Error(`Provenance join mismatch while generating ${id} from ${sourcePath}`);
  }

  return {
    kind: 'recorded',
    id,
    label,
    isPreparedRepair: false,
    sourcePath,
    testedRevision,
    environment: 'LIVE_HARDWARE + LIVE_TESTNET',
    captureTime: rec.capture?.startedAt ?? pub.completedAt,
    summary,
    record: rec,
    payment,
    ...(drill.build
      ? {
          build: {
            baseCommit: drill.build.base,
            diffSha256: drill.build.diffSha256,
            imageSha256: drill.build.imageSha256,
            patchText: readText(drill.build.patchPath),
            sourcePath: drill.build.patchPath,
          },
        }
      : {}),
  };
}

function buildHardwareObservation({
  id,
  label,
  isPreparedRepair,
  sourcePath,
  testedRevision,
  summary,
  notes,
  buildRecord,
  buildSourcePath,
  patchText,
}) {
  const rec = readJson(sourcePath);
  assertValidBenchRecord(rec, sourcePath);
  if (buildRecord) {
    assertValidBenchRecord(buildRecord, buildSourcePath ?? sourcePath);
  }
  return {
    kind: 'recorded',
    id,
    label,
    isPreparedRepair,
    sourcePath,
    testedRevision,
    environment: 'LIVE_HARDWARE',
    captureTime: rec.capture.startedAt,
    summary,
    notes,
    record: rec,
    ...(buildRecord && buildRecord.status === 'ADMITTED'
      ? {
          build: {
            baseCommit: buildRecord.base,
            diffSha256: buildRecord.diffSha256,
            imageSha256: buildRecord.imageSha256,
            patchText,
            sourcePath: buildSourcePath,
          },
        }
      : {}),
  };
}

const ensProof = readJson('evidence/p2/3/ens-profile-proof.json');
const testUsdDeployProof = readJson('evidence/p2/1b/signet/deploy-proof.json');
const guardProof = readJson('evidence/p2/3/guard-deploy-proof.json');
const benchConfig = readJson('firmware/runner/bench.json');

const m5RefundScanner = readJson('evidence/p2/5/drill-1-refund.json');
const m5TimeoutDrill = readJson('evidence/p2/5/drill-2-timeout.json');
const s7Close = readJson('evidence/p2/5/session-7-close.json');

const m3PaidFail = readJson('evidence/p2/3/drill-2-paid-fail.json');
const m3RefundCapture = readJson('evidence/p2/3/drill-1-capture-interrupted.json');
const m3RefundRestore = readJson('evidence/p2/3/drill-1-refund.json');

const m4BuildEmpty = readJson('evidence/p1/4/local/build-led-empty-diff.json');
const m4BuildRepair = readJson('evidence/p1/4/local/build-repair-led.json');
const m4RepairPatch = readText('evidence/p1/4/local/repair-led.patch');

const s7Fail = readJson('evidence/p2/5/session-7-paid-fail.json');
const s7Pass = readJson('evidence/p2/5/session-7-paid-pass.json');
const s7Cap = readJson('evidence/p2/5/session-7-cap-simulation.json');
const s7Count = readText('evidence/p1/4/count-after-close.json')
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line))[0];

const session7JoinedReplay = {
  fail: buildPaidObservation({
    id: 'session-7-paid-fail',
    label: 'Session 7 Baseline FAIL (Run 4)',
    sourcePath: 'evidence/p2/5/session-7-paid-fail.json',
    testedRevision: s7Fail.testedRevision,
    summary:
      'Unmodified firmware/example built (efe4178d...) and ran in Session 7. UART printed name=LabSensor + advertising started while Board B captured 02 01 06 (ADV_NAME_MISSING). Settled 0.02 TestUSD.',
    drill: s7Fail,
  }),
  pass: buildPaidObservation({
    id: 'session-7-paid-pass',
    label: 'Session 7 Agent Repair PASS (Run 5)',
    sourcePath: 'evidence/p2/5/session-7-paid-pass.json',
    testedRevision: s7Pass.testedRevision,
    summary:
      'Agent authored a 4-line repair in firmware/example/main/ble_adv.c (991b5561..., distinct from P1 prepared repair). Board B captured 02 01 06 0a 09 4c 61 62 53 65 6e 73 6f 72 ("LabSensor", ADV_NAME_MATCH). Settled 0.02 TestUSD.',
    drill: s7Pass,
  }),
  capProof: {
    sessionId: s7Cap.sessionId,
    simulationOnly: s7Cap.simulationOnly,
    revertName: s7Cap.revertName,
    revertData: s7Cap.revertData,
    runCount: s7Cap.runCount,
    remainingAtomic: s7Cap.remainingAtomic,
    quoteHash: s7Cap.quoteHash,
    calldata: s7Cap.calldata,
  },
  physicalCount: {
    sinceUtc: s7Count.since,
    count: s7Count.count,
    jobIds: s7Count.jobs.map((j) => j.jobId),
    digests: s7Count.jobs.map((j) => j.imageSha256),
  },
};

const observations = [
  buildPaidObservation({
    id: 'm5-refund-scanner',
    label: 'M5 Infrastructure Refund (Session 9 · Run 7)',
    sourcePath: 'evidence/p2/5/drill-1-refund.json',
    testedRevision: '56f2e07',
    summary:
      'Board B scanner was unplugged post-reserve. Lab worker observed INFRA_ERROR / SCANNER_UNAVAILABLE and called SessionGuard.refund(7, reasonHash), returning 0.02 TestUSD directly to buyer.',
    drill: m5RefundScanner,
  }),
  buildPaidObservation({
    id: 'm3-paid-fail',
    label: 'M3 Paid Baseline FAIL (Session 3 · Run 3)',
    sourcePath: 'evidence/p2/3/drill-2-paid-fail.json',
    testedRevision: '604df44',
    summary:
      'Board A printed "advertising started", while Board B captured 43 primary packets of 02 01 06 with no local name. Valid FAIL measurement settled 0.02 TestUSD to lab.',
    drill: m3PaidFail,
  }),
  buildPaidObservation({
    id: 'm3-refund-capture',
    label: 'M3 Infrastructure Refund (Board B Disconnected)',
    sourcePath: 'evidence/p2/3/drill-1-capture-interrupted.json',
    testedRevision: '604df44',
    summary:
      'Board B scanner was unplugged mid-capture. Runner emitted INFRA_ERROR / CAPTURE_INTERRUPTED and SessionGuard refunded 0.02 TestUSD directly to buyer.',
    drill: m3RefundCapture,
  }),
  buildPaidObservation({
    id: 'm3-refund-restore',
    label: 'M3 Infrastructure Refund (Restore Serial Drop)',
    sourcePath: 'evidence/p2/3/drill-1-refund.json',
    testedRevision: '604df44',
    summary:
      'Golden restore serial link dropped after capture. Runner emitted INFRA_ERROR / RESTORE_FAILED and SessionGuard refunded 0.02 TestUSD to buyer.',
    drill: m3RefundRestore,
  }),
  buildHardwareObservation({
    id: 'm4-local-fail',
    label: 'M4 Example Baseline FAIL (Hardware-Only)',
    isPreparedRepair: false,
    sourcePath: 'evidence/p1/4/local/p1-m4-example-02/result.json',
    testedRevision: '8354774',
    summary:
      'Unmodified firmware/example built reproducibly (efe4178d...). UART reported name=LabSensor + advertising started; Board B captured 02 01 06.',
    notes: 'Hardware-only bench verification (no Signet payment or buyer agent).',
    buildRecord: m4BuildEmpty,
    buildSourcePath: 'evidence/p1/4/local/build-led-empty-diff.json',
  }),
  buildHardwareObservation({
    id: 'm4-local-repair-pass',
    label: 'M4 Prepared Repair PASS (Hardware-Only)',
    isPreparedRepair: true,
    sourcePath: 'evidence/p1/4/local/p1-m4-repair-04/result.json',
    testedRevision: '8354774',
    summary:
      'Prepared 4-line GAP name repair diff built (f6667abc...) and passed on the same boards: Board B captured 02 01 06 0a 09 4c 61 62 53 65 6e 73 6f 72 ("LabSensor").',
    notes: 'Labeled prepared repair (hardware-only, no chain settlement).',
    buildRecord: m4BuildRepair,
    buildSourcePath: 'evidence/p1/4/local/build-repair-led.json',
    patchText: m4RepairPatch,
  }),
  buildHardwareObservation({
    id: 'm1a-buggy',
    label: 'M1A Reference Buggy Capture (Hardware-Only)',
    isPreparedRepair: false,
    sourcePath: 'evidence/p1/1a/p1-1a-buggy-01/result.json',
    testedRevision: 'd2e160a',
    summary: 'Initial M1A hardware proof establishing DUT 94:A9:90:1C:80:52 primary payload 02 01 06.',
    notes: 'Hardware-only M1A reference capture.',
  }),
  buildHardwareObservation({
    id: 'm1a-fixed',
    label: 'M1A Reference Fixed Capture (Hardware-Only)',
    isPreparedRepair: false,
    sourcePath: 'evidence/p1/1a/p1-1a-fixed-01/result.json',
    testedRevision: 'd2e160a',
    summary: 'Initial M1A hardware proof establishing PASS payload with complete local name LabSensor.',
    notes: 'Hardware-only M1A reference capture.',
  }),
];

export function buildPublicData(options = {}) {
  const joinedReplay = options.joinedReplay === undefined ? session7JoinedReplay : options.joinedReplay;
  let paidReplayComplete = false;
  let joinedObservations = [];

  if (joinedReplay) {
    assertValidBenchRecord(joinedReplay.fail.record, joinedReplay.fail.sourcePath);
    assertValidBenchRecord(joinedReplay.pass.record, joinedReplay.pass.sourcePath);
    validateJoinedPaidReplay({
      ...joinedReplay,
      preparedPatchTexts: [
        ...(joinedReplay.preparedPatchTexts ?? []),
        m4RepairPatch,
      ],
      preparedImageDigests: [
        ...(joinedReplay.preparedImageDigests ?? []),
        m4BuildRepair.imageSha256,
      ],
    });
    paidReplayComplete = true;
    joinedObservations = [joinedReplay.fail, joinedReplay.pass];
  }

  for (const obs of [...joinedObservations, ...observations]) {
    validateProvenanceJoin(obs);
  }

  const chainProofs = {
    infrastructure: [
      normalizeTxProof(
        'ensPublish',
        'ENSv2 bench402.eth Profile Publish (Sepolia)',
        ensProof,
        'sepolia',
      ),
      normalizeTxProof(
        'deploy',
        'TestUSD Token Deploy (Tachi Signet)',
        testUsdDeployProof,
        'tachi-signet-1',
      ),
      normalizeTxProof(
        'deploy',
        'SessionGuard Escrow Deploy (Tachi Signet)',
        guardProof,
        'tachi-signet-1',
      ),
    ],
    session7CapSimulation: {
      ...session7JoinedReplay.capProof,
      blockHeight: s7Cap.blockHeight,
      sourcePath: 'evidence/p2/5/session-7-cap-simulation.json',
    },
    session7Close: {
      sessionId: String(s7Close.sessionId),
      returnedAmountAtomic: String(s7Close.returnedAmount),
      sourcePath: 'evidence/p2/5/session-7-close.json',
      transaction: normalizeTxProof(
        'closeSession',
        'Close Session 7 (SessionClosedEvent)',
        s7Close.tx,
        'tachi-signet-1',
      ),
    },
    timeoutDrill: {
      sessionId: String(m5TimeoutDrill.sessionId),
      runId: String(m5TimeoutDrill.runId),
      jobId: m5TimeoutDrill.jobId,
      quoteHash: m5TimeoutDrill.quoteHash,
      leaseDeadline: String(m5TimeoutDrill.leaseDeadline),
      sourcePath: 'evidence/p2/5/drill-2-timeout.json',
      preExpiryRefusals: m5TimeoutDrill.preExpiryRefusals,
      transactions: buildLifecycleTransactions(m5TimeoutDrill.txs),
    },
  };

  validateChainProofs(chainProofs);

  return {
    generatedFrom: 'site/scripts/generate-public-data.mjs',
    identity: {
      ensName: ensProof.observed.name,
      ensNetwork: 'sepolia',
      ensResolver: ensProof.resolver,
      ensPublishTx: ensProof.publishTxHash,
      healthEndpoint: ensProof.observed.endpoint,
      signetNetwork: 'tachi-signet-1',
      signetChainId: guardProof.chainId,
      testUsdContract: guardProof.token,
      sessionGuardContract: guardProof.contract,
      guardDeployTx: guardProof.hash,
      labPayeeAddress: guardProof.lab,
      benchId: benchConfig.benchId,
      dutSerialId: benchConfig.dut.bridgeSerial,
      dutAddress: benchConfig.dut.bleAddress,
      instrumentSerialId: benchConfig.instrument.bridgeSerial,
      pinnedBaseCommit: benchConfig.example.commit,
      recipe: 'ble.adv',
      expectedName: 'LabSensor',
      windowMs: 5000,
    },
    paidReplayComplete,
    paidReplayNotice: paidReplayComplete
      ? `Complete single-session paid replay verified for Session ${joinedReplay.fail.payment.sessionId} (paid FAIL, agent-authored PASS, RunCapExceeded simulation, physical count 2).`
      : 'A complete single-session paid replay (matching paid FAIL, agent-authored diff, paid PASS, and RunCapExceeded cap proof) will publish here once the joined Session 4 / M5 live rehearsal completes. Meanwhile, inspect the live M3 paid FAIL, live M3 infrastructure refunds, and P1 hardware-only repair pair independently below.',
    observations: [...joinedObservations, ...observations],
    chainProofs,
    simulatorScenario: {
      kind: 'simulator',
      scenarioId: 'ble-adv-missing-name-walkthrough',
      title: 'Primary advertising payload diagnosis and repair',
      recipe: 'ble.adv',
      expectedName: 'LabSensor',
      dutAddress: benchConfig.dut.bleAddress,
      uartExcerpt:
        'ble-sensor-demo addr=94:A9:90:1C:80:52 name=LabSensor\nadvertising started',
      baselinePrimaryHex: '020106',
      repairedPrimaryHex: '0201060a094c616253656e736f72',
      repairedPatch: m4RepairPatch,
      steps: [
        {
          id: 'uart-claim',
          title: '1. Read UART claim from Board A',
          actor: 'buyer',
          summary:
            'Firmware logs "name=LabSensor" and "advertising started" over serial. Software self-report looks healthy.',
          commandLabel: 'uart-a · boot log',
        },
        {
          id: 'primary-capture',
          title: '2. Inspect Board B primary RF capture',
          actor: 'scanner',
          summary:
            'Independent receiver captures 02 01 06 (Flags only). No Complete Local Name (0x09) field appears in the 31-byte primary PDU -> FAIL / ADV_NAME_MISSING.',
          commandLabel: 'ble.adv · primary ADV_IND',
        },
        {
          id: 'reveal-repair',
          title: '3. Patch advertising builder in ble_adv.c',
          actor: 'buyer',
          summary:
            'Copy ble_svc_gap_device_name() into fields.name with name_is_complete = 1 before calling ble_gap_adv_set_fields(&fields).',
          commandLabel: 'diff · firmware/example/main/ble_adv.c',
        },
        {
          id: 'predicted-packet',
          title: '4. Inspect predicted primary payload bytes',
          actor: 'scanner',
          summary:
            'Encoding Complete Local Name "LabSensor" appends 0a 09 4c 61 62 53 65 6e 73 6f 72 (14 bytes total <= 31-byte legacy limit) -> predicted ADV_NAME_MATCH.',
          commandLabel: 'AD structure · 0x01 Flags + 0x09 Name',
        },
        {
          id: 'compare-hardware',
          title: '5. Compare against recorded hardware capture',
          actor: 'lab',
          summary:
            'Byte-for-byte match against P1 hardware repair capture (p1-m4-repair-04, prepared repair, hardware-only).',
          commandLabel: 'compare · P1 recorded bytes',
        },
      ],
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const data = buildPublicData();
  const output = `// AUTO-GENERATED by site/scripts/generate-public-data.mjs — DO NOT EDIT MANUALLY.
// Every bench measurement record below was validated against schema/bench-v1.schema.json (Draft 2020-12).
import type { BenchPublicData } from './types.ts';

export const BENCH_PUBLIC_DATA: BenchPublicData = ${JSON.stringify(data, null, 2)};
`;

  writeFileSync(resolve(SITE_ROOT, 'src/data/publicData.ts'), output, 'utf8');
  console.log(
    `Generated site/src/data/publicData.ts (${data.observations.length} schema-valid & provenance-verified observations).`,
  );
}
