export type BenchEnvironment =
  | 'LIVE_HARDWARE + LIVE_TESTNET'
  | 'LIVE_HARDWARE'
  | 'LIVE_TESTNET'
  | 'LOCAL_PASS'
  | 'MOCKED';

export interface BenchPacketRecord {
  offsetMs: number;
  advertiser: string;
  payloadHex: string;
}

export interface BenchRunMeasurementRecord {
  version: 1;
  source: 'hardware' | 'fixture';
  command: 'run';
  jobId: string;
  recipe: 'ble.adv';
  expectedName: string;
  outcome: 'PASS' | 'FAIL' | 'INFRA_ERROR' | 'BUSY';
  flashedSha256?: string;
  boards?: {
    benchId: string;
    dutSerialId: string;
    instrumentSerialId: string;
    dutAddress: string;
  };
  control?: {
    goldenBeaconSeen: boolean;
  };
  capture?: {
    startedAt: string;
    durationMs: number;
    primaryPackets: BenchPacketRecord[];
  };
  uart?: {
    excerpt: string;
  };
  finding: {
    code: string;
    detail: string;
  };
}

export interface DecodedEventProof {
  eventName: string;
  args: Record<string, string | number | boolean>;
  logIndex: number;
}

export interface RawLogProof {
  logIndex: number;
  address: string;
  topics: string[];
  data: string;
}

export type TransactionStage =
  | 'openSession'
  | 'reserve'
  | 'settle'
  | 'refund'
  | 'claimTimeout'
  | 'closeSession'
  | 'deploy'
  | 'ensPublish';

export interface OnChainTransactionProof {
  stage: TransactionStage;
  label: string;
  network: 'tachi-signet-1' | 'sepolia';
  hash: string;
  explorerUrl: string;
  contract: string;
  sender: string;
  state: 'committed' | 'pending' | 'success';
  blockHeight: string;
  blockTime?: number;
  txIndex?: number;
  status: number;
  gasUsed?: string;
  feeSats?: string;
  refundSats?: string;
  refundVtxoId?: string;
  returnData?: string;
  checkedAt?: string;
  events: DecodedEventProof[];
  logs: RawLogProof[];
}

export interface RecordedPaymentProvenance {
  sessionId: string;
  runId: string;
  jobId: string;
  admittedSha256: string;
  amountAtomic: string;
  tokenSymbol: 'TestUSD';
  quoteHash: string;
  reserveTx: string;
  terminalKind: 'settlement' | 'refund';
  terminalState: 'committed' | 'pending';
  terminalTx: string;
  digestHash: string;
  explorerUrl?: string;
  reserveExplorerUrl?: string;
  buyerAddress?: string;
  payeeAddress?: string;
  guardContract?: string;
  openSessionTx?: string;
  openSessionExplorerUrl?: string;
  closeSessionTx?: string;
  closeSessionExplorerUrl?: string;
  transactions?: OnChainTransactionProof[];
  reservationSessionId: string;
  reservationRunId: string;
  settlementRunId: string;
  settlementJobId: string;
  quoteJobId: string;
  quoteSessionId: string;
}

export interface RecordedBuildMetadata {
  baseCommit: string;
  diffSha256: string;
  imageSha256: string;
  patchText?: string;
  sourcePath: string;
}

/** Historical physical or paid observation derived from checked-in evidence. */
export interface RecordedObservation {
  kind: 'recorded';
  id: string;
  label: string;
  isPreparedRepair: boolean;
  sourcePath: string;
  testedRevision: string;
  environment: BenchEnvironment;
  captureTime: string;
  summary?: string;
  record: BenchRunMeasurementRecord;
  payment?: RecordedPaymentProvenance;
  build?: RecordedBuildMetadata;
  notes?: string;
}

export interface SimulatorStepSpec {
  id: string;
  title: string;
  actor: 'buyer' | 'lab' | 'scanner';
  summary: string;
  commandLabel: string;
}

/** Browser-local scripted walkthrough & byte-editor scenario (never carries chain receipts or timestamps). */
export interface SimulatorScenario {
  kind: 'simulator';
  scenarioId: string;
  title: string;
  recipe: 'ble.adv';
  expectedName: string;
  dutAddress: string;
  uartExcerpt: string;
  baselinePrimaryHex: string;
  repairedPrimaryHex: string;
  repairedPatch: string;
  steps: SimulatorStepSpec[];
}

export type BenchAvailabilityStatus = 'Available' | 'Busy' | 'Offline' | 'Unknown';

export interface LiveTimelineEvent {
  id: string;
  at: string;
  kind: 'tool' | 'state' | 'diff' | 'measurement' | 'payment' | 'error';
  title: string;
  detail: string;
  payload?: Record<string, unknown>;
}

/** Live response snapshot from the persistent P2 judge service. */
export interface LiveSessionSnapshot {
  kind: 'live';
  visitorSessionId: string;
  signetSessionId?: string;
  availability: {
    status: BenchAvailabilityStatus;
    lastCheckedAt: string | null;
    hardwareDispatchAvailable: boolean | null;
    liveSessionsAvailable: boolean;
    reason?: string;
  };
  workflowStatus:
    | 'idle'
    | 'running'
    | 'completed'
    | 'failed'
    | 'live_unavailable';
  remainingAtomic: string;
  spentAtomic: string;
  runCount: number;
  maxRuns: number;
  proposedDiff?: string;
  timeline: LiveTimelineEvent[];
  measurements: Array<{
    jobId: string;
    runId?: string;
    outcome: 'PASS' | 'FAIL' | 'INFRA_ERROR' | 'BUSY';
    findingCode: string;
    findingDetail: string;
    flashedSha256?: string;
    admittedSha256?: string;
    primaryHex?: string;
    uartExcerpt?: string;
    paymentState?: 'reserved' | 'settled' | 'refunded' | 'pending' | 'timeout_claimable';
    reserveTx?: string;
    terminalTx?: string;
  }>;
  capSimulation?: {
    revertData: string;
    revertName: string;
    quoteHash?: string;
    calldata?: string;
    blockHeight?: string;
    benchExecutionCount?: number;
  };
  errorMessage?: string;
}

export interface BenchIdentityMetadata {
  ensName: string;
  ensNetwork: 'sepolia';
  ensResolver: string;
  ensPublishTx: string;
  healthEndpoint: string;
  signetNetwork: 'tachi-signet-1';
  signetChainId: number;
  testUsdContract: string;
  sessionGuardContract: string;
  guardDeployTx: string;
  labPayeeAddress: string;
  benchId: string;
  dutSerialId: string;
  dutAddress: string;
  instrumentSerialId: string;
  pinnedBaseCommit: string;
  recipe: 'ble.adv';
  expectedName: string;
  windowMs: number;
}

export interface JoinedCapProof {
  sessionId: string;
  simulationOnly: true;
  revertName: 'RunCapExceeded';
  revertData: '0xcd270357';
  runCount: number;
  remainingAtomic: string;
  quoteHash: string;
  calldata: string;
}

export interface JoinedPhysicalCountProof {
  sinceUtc: string;
  count: number;
  jobIds: [string, string];
  digests: [string, string];
}

export interface JoinedPaidReplay {
  fail: RecordedObservation;
  pass: RecordedObservation;
  capProof: JoinedCapProof;
  physicalCount: JoinedPhysicalCountProof;
  preparedPatchTexts?: string[];
  preparedImageDigests?: string[];
}

export interface TimeoutDrillProof {
  sessionId: string;
  runId: string;
  jobId: string;
  quoteHash: string;
  leaseDeadline: string;
  sourcePath: string;
  preExpiryRefusals: {
    claimTimeoutBeforeDeadline: string;
    closeSessionWithLiveReservation: string;
  };
  transactions: OnChainTransactionProof[];
}

export interface SessionCloseProof {
  sessionId: string;
  returnedAmountAtomic: string;
  sourcePath: string;
  transaction: OnChainTransactionProof;
}

export interface BenchChainProofs {
  infrastructure: OnChainTransactionProof[];
  session7CapSimulation: JoinedCapProof & {
    blockHeight?: string;
    sourcePath: string;
  };
  session7Close: SessionCloseProof;
  timeoutDrill: TimeoutDrillProof;
}

export interface BenchPublicData {
  generatedFrom: string;
  identity: BenchIdentityMetadata;
  paidReplayComplete: boolean;
  paidReplayNotice: string;
  observations: RecordedObservation[];
  chainProofs: BenchChainProofs;
  simulatorScenario: SimulatorScenario;
}
