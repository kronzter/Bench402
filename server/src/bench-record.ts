import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020, type ErrorObject } from 'ajv/dist/2020.js';
import addFormatsModule, { type FormatsPlugin } from 'ajv-formats';
import benchSchema from '../../schema/bench-v1.schema.json' with { type: 'json' };
import passFixture from '../../schema/fixtures/bench-pass.json' with { type: 'json' };
import failFixture from '../../schema/fixtures/bench-fail.json' with { type: 'json' };
import benchConfig from '../../firmware/runner/bench.json' with { type: 'json' };

const __dirname = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(__dirname, '..', '..');

export type BenchSource = 'fixture' | 'hardware';
export type ImageSelection = 'buggy' | 'fixed';
export type RunImageSelection = ImageSelection | 'built';
export interface BuiltBuildRef {
  buildId: string;
  base: string;
  diffSha256: string;
}
export type HealthStatus = 'READY' | 'BUSY' | 'UNAVAILABLE';
export type PassFindingCode = 'ADV_NAME_MATCH';
export type FailFindingCode =
  | 'ADV_NAME_MISSING'
  | 'ADV_NAME_MISMATCH'
  | 'ADV_FLAGS_INVALID'
  | 'ADV_PAYLOAD_MALFORMED';
export type InfraFindingCode =
  | 'ADV_NOT_SEEN'
  | 'CONTROL_BEACON_MISSING'
  | 'SCANNER_UNAVAILABLE'
  | 'BOARD_ID_MISMATCH'
  | 'FLASH_FAILED'
  | 'RESTORE_FAILED'
  | 'CAPTURE_INTERRUPTED';

export interface BenchBoards {
  benchId: string;
  dutSerialId: string;
  instrumentSerialId: string;
  dutAddress: string;
}

export interface BenchPacket {
  offsetMs: number;
  advertiser: string;
  payloadHex: string;
}

export interface BenchCapture {
  startedAt: string;
  durationMs: number;
  primaryPackets: BenchPacket[];
}

export interface BenchHealthRecord {
  version: 1;
  source: BenchSource;
  command: 'health';
  status: HealthStatus;
  benchId: string;
}

export interface BenchRunBase {
  version: 1;
  source: BenchSource;
  command: 'run';
  jobId: string;
  recipe: 'ble.adv';
  expectedName: string;
}

export interface BenchMeasurementFields {
  flashedSha256: string;
  boards: BenchBoards;
  control: { goldenBeaconSeen: true };
  capture: BenchCapture;
  uart: { excerpt: string };
}

export interface BenchPassRecord extends BenchRunBase, BenchMeasurementFields {
  outcome: 'PASS';
  finding: { code: PassFindingCode; detail: string };
}

export interface BenchFailRecord extends BenchRunBase, BenchMeasurementFields {
  outcome: 'FAIL';
  finding: { code: FailFindingCode; detail: string };
}

export interface BenchInfraErrorRecord extends BenchRunBase {
  outcome: 'INFRA_ERROR';
  finding: { code: InfraFindingCode; detail: string };
  flashedSha256?: string;
  boards?: BenchBoards;
  control?: { goldenBeaconSeen: boolean };
  capture?: BenchCapture;
  uart?: { excerpt: string };
}

export interface BenchBusyRecord extends BenchRunBase {
  outcome: 'BUSY';
  finding: { code: 'BENCH_BUSY'; detail: string };
}

export type BenchRunRecord =
  | BenchPassRecord
  | BenchFailRecord
  | BenchInfraErrorRecord
  | BenchBusyRecord;

export type BenchBuildRejectCode =
  | 'BASE_NOT_PINNED'
  | 'DIFF_POLICY'
  | 'DIFF_DOES_NOT_APPLY'
  | 'COMPILE_ERROR'
  | 'IMAGE_INVALID';

export type BenchBuildUnavailableCode =
  | 'LAB_NOT_CONFIGURED'
  | 'BUILD_BUSY'
  | 'BUILD_TIMEOUT'
  | 'BUILD_ENV'
  | 'LAB_INTERNAL';

export type BenchBuildRecord =
  | {
      version: 1;
      command: 'build';
      base: string;
      diffSha256: string;
      status: 'ADMITTED';
      imageSha256: string;
      imagePath: string;
    }
  | {
      version: 1;
      command: 'build';
      base: string;
      diffSha256: string;
      status: 'REJECTED';
      reason: { code: BenchBuildRejectCode; detail: string };
    }
  | {
      version: 1;
      command: 'build';
      base: string;
      diffSha256: string;
      status: 'UNAVAILABLE';
      reason: { code: BenchBuildUnavailableCode; detail: string };
    };

export interface BenchCountRecord {
  version: 1;
  command: 'count';
  count: number;
  since: string;
  jobs: Array<{
    jobId: string;
    imageSha256: string | null;
    outcome: 'PASS' | 'FAIL' | 'INFRA_ERROR' | null;
  }>;
}

export type BenchRecord = BenchHealthRecord | BenchRunRecord | BenchBuildRecord | BenchCountRecord;

export interface BenchProfile {
  source: BenchSource;
  benchId: string;
  dutSerialId: string;
  instrumentSerialId: string;
  dutAddress: string;
  windowMs: number;
}

export interface AdmittedImage {
  image: RunImageSelection;
  imagePath: string;
  admittedSha256: string;
  build?: BuiltBuildRef;
}

export interface BenchIntent {
  jobId: string;
  recipe: 'ble.adv';
  expectedName: string;
  image: RunImageSelection;
  imagePath: string;
  admittedSha256: string;
  expectedSource: BenchSource;
  benchId: string;
  build?: BuiltBuildRef;
}

export const BLE_ADV_WINDOW_MS = 5000;
const APP_PARTITION_BYTES = 0x100000;
export const PINNED_EXAMPLE_BASE = benchConfig.example.commit;

export const FIXTURE_PROFILE: BenchProfile = Object.freeze({
  source: 'fixture',
  benchId: failFixture.boards.benchId,
  dutSerialId: failFixture.boards.dutSerialId,
  instrumentSerialId: failFixture.boards.instrumentSerialId,
  dutAddress: failFixture.boards.dutAddress,
  windowMs: BLE_ADV_WINDOW_MS,
});

export const APPROVED_HARDWARE_DIGESTS: Readonly<Record<ImageSelection, string>> = Object.freeze({
  buggy: '517025618dc1329f5cef76d0f81ad21e9f6be087c8cf39beeace1585bb06d58c',
  fixed: 'e90211b4306dffa735141b8e69acf12051404450a5c9b6b2351e7fa82ad0e29a',
});

export const FIXTURE_IMAGES: Readonly<Record<ImageSelection, AdmittedImage>> = Object.freeze({
  buggy: Object.freeze({
    image: 'buggy',
    imagePath: 'buggy.bin',
    admittedSha256: failFixture.flashedSha256,
  }),
  fixed: Object.freeze({
    image: 'fixed',
    imagePath: 'fixed.bin',
    admittedSha256: passFixture.flashedSha256,
  }),
});

const JOB_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const WINDOWS_RESERVED_RE = /^(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])$/i;
const SHA256_RE = /^[0-9a-f]{64}$/;

// Compile the Draft 2020-12 schema once with strict validation and no coercion/defaults/mutation.
// Gate 0 bench-v1.schema.json places unevaluatedProperties alongside allOf without a top-level type keyword.
const ajv = new Ajv2020({
  strict: true,
  strictTypes: false,
  coerceTypes: false,
  useDefaults: false,
  removeAdditional: false,
  validateFormats: true,
  allErrors: true,
});
const addFormats: FormatsPlugin =
  typeof addFormatsModule === 'function'
    ? addFormatsModule
    : (addFormatsModule as { default: FormatsPlugin }).default;
addFormats(ajv);
const validateBenchRecordSchema = ajv.compile<BenchRecord>(benchSchema);

function formatAjvErrors(errors: ErrorObject[] | null | undefined): string {
  if (!errors || errors.length === 0) return 'unknown schema error';
  return errors
    .slice(0, 5)
    .map((e) => `${e.instancePath || '/'} ${e.message ?? 'invalid'}`)
    .join('; ');
}

function validateAgainstSchema(record: unknown): BenchRecord {
  if (!validateBenchRecordSchema(record)) {
    throw Error(`Invalid bench v1 record: ${formatAjvErrors(validateBenchRecordSchema.errors)}`);
  }
  return record;
}

export async function loadHardwareProfile(benchPath = resolve(REPO_ROOT, 'firmware/runner/bench.json')): Promise<BenchProfile> {
  const raw = JSON.parse(await readFile(benchPath, 'utf8')) as typeof benchConfig;
  if (
    !raw ||
    typeof raw.benchId !== 'string' ||
    !raw.dut?.bridgeSerial ||
    !raw.dut?.bleAddress ||
    !raw.instrument?.bridgeSerial
  ) {
    throw Error(`Invalid hardware bench configuration at ${benchPath}`);
  }
  return {
    source: 'hardware',
    benchId: raw.benchId,
    dutSerialId: raw.dut.bridgeSerial,
    instrumentSerialId: raw.instrument.bridgeSerial,
    dutAddress: raw.dut.bleAddress,
    windowMs: BLE_ADV_WINDOW_MS,
  };
}

export function getHardwareProfileSync(): BenchProfile {
  return {
    source: 'hardware',
    benchId: benchConfig.benchId,
    dutSerialId: benchConfig.dut.bridgeSerial,
    instrumentSerialId: benchConfig.instrument.bridgeSerial,
    dutAddress: benchConfig.dut.bleAddress,
    windowMs: BLE_ADV_WINDOW_MS,
  };
}

export function validateJobId(jobId: string): string {
  if (typeof jobId !== 'string' || !JOB_ID_RE.test(jobId)) {
    throw Error('Invalid jobId: must match ^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$');
  }
  if (jobId.endsWith('.')) {
    throw Error('Invalid jobId: trailing dots are not permitted');
  }
  const stem = jobId.split('.')[0];
  if (WINDOWS_RESERVED_RE.test(stem)) {
    throw Error(`Invalid jobId: ${stem} is a reserved Windows device name`);
  }
  return jobId;
}

export function jobIdCanonicalKey(jobId: string): string {
  return validateJobId(jobId).toLowerCase();
}

export function generateJobId(): string {
  return `p2-m2-${randomUUID().toLowerCase()}`;
}

export function assertImageSelection(image: string): asserts image is ImageSelection {
  if (image !== 'buggy' && image !== 'fixed') {
    throw Error(`Unsupported image selection ${JSON.stringify(image)}: only 'buggy' and 'fixed' are permitted`);
  }
}

export async function admitImage(
  selection: ImageSelection,
  source: BenchSource,
  options?: { approvedPath?: string; imagePathOverride?: string },
): Promise<AdmittedImage> {
  assertImageSelection(selection);
  if (source === 'fixture') {
    return { ...FIXTURE_IMAGES[selection] };
  }
  const approvedPath = options?.approvedPath ?? resolve(REPO_ROOT, 'firmware/runner/approved.json');
  const approved = JSON.parse(await readFile(approvedPath, 'utf8')) as Record<string, { label?: string; file?: string }>;
  const expectedDigest = APPROVED_HARDWARE_DIGESTS[selection];
  const entry = approved[expectedDigest];
  if (!entry || typeof entry.file !== 'string' || !entry.file) {
    throw Error(`Approved manifest missing expected ${selection} digest ${expectedDigest}`);
  }
  const imagePath = options?.imagePathOverride ?? resolve(REPO_ROOT, entry.file);
  const bytes = await readFile(imagePath);
  if (bytes.byteLength === 0 || bytes.byteLength > APP_PARTITION_BYTES) {
    throw Error(`Firmware image ${imagePath} size ${bytes.byteLength} exceeds 1 MiB factory partition bounds`);
  }
  const actualDigest = createHash('sha256').update(bytes).digest('hex');
  if (actualDigest !== expectedDigest || !(actualDigest in approved)) {
    throw Error(
      `Firmware image ${imagePath} SHA-256 ${actualDigest} does not match approved ${selection} digest ${expectedDigest}`,
    );
  }
  return {
    image: selection,
    imagePath,
    admittedSha256: actualDigest,
  };
}

export async function admitBuiltImage(params: {
  buildId: string;
  base: string;
  diffSha256: string;
  imagePath: string;
  expectedSha256: string;
}): Promise<AdmittedImage & { build: BuiltBuildRef }> {
  const buildId = validateJobId(params.buildId);
  if (!/^[0-9a-f]{40}$/.test(params.base)) {
    throw Error(`Invalid built base commit ${params.base}`);
  }
  if (!SHA256_RE.test(params.diffSha256) || !SHA256_RE.test(params.expectedSha256)) {
    throw Error('Invalid diffSha256 or expectedSha256 for built image');
  }
  if (!params.imagePath) {
    throw Error('Built image admission requires an internal imagePath');
  }
  const bytes = await readFile(params.imagePath);
  if (bytes.byteLength === 0 || bytes.byteLength > APP_PARTITION_BYTES) {
    throw Error(`Built firmware image ${params.imagePath} size ${bytes.byteLength} exceeds 1 MiB factory partition bounds`);
  }
  const actualDigest = createHash('sha256').update(bytes).digest('hex');
  if (actualDigest !== params.expectedSha256) {
    throw Error(
      `Built firmware image ${params.imagePath} SHA-256 ${actualDigest} does not match admitted ${params.expectedSha256}`,
    );
  }
  const build: BuiltBuildRef = {
    buildId,
    base: params.base,
    diffSha256: params.diffSha256,
  };
  return {
    image: 'built',
    imagePath: params.imagePath,
    admittedSha256: actualDigest,
    build,
  };
}

export function createIntent(params: {
  jobId: string;
  expectedName: string;
  image: RunImageSelection;
  source: BenchSource;
  profile: BenchProfile;
  admittedSha256?: string;
  imagePath?: string;
  build?: BuiltBuildRef;
}): BenchIntent {
  const jobId = validateJobId(params.jobId);
  if (typeof params.expectedName !== 'string' || params.expectedName.length < 1) {
    throw Error('expectedName must be a non-empty string');
  }
  if (params.profile.source !== params.source) {
    throw Error(`Profile source ${params.profile.source} does not match intent source ${params.source}`);
  }
  let imagePath: string;
  let admittedSha256: string;
  let build: BuiltBuildRef | undefined;
  if (params.image === 'built') {
    if (!params.build || !params.imagePath || !params.admittedSha256) {
      throw Error('Built intent requires explicit build metadata, imagePath, and admittedSha256');
    }
    if (!/^[0-9a-f]{40}$/.test(params.build.base) || !SHA256_RE.test(params.build.diffSha256)) {
      throw Error('Invalid build base or diffSha256 in built intent');
    }
    validateJobId(params.build.buildId);
    imagePath = params.imagePath;
    admittedSha256 = params.admittedSha256;
    build = { ...params.build };
  } else {
    assertImageSelection(params.image);
    if (params.source === 'fixture') {
      const fallback = FIXTURE_IMAGES[params.image];
      imagePath = params.imagePath ?? fallback.imagePath;
      admittedSha256 = params.admittedSha256 ?? fallback.admittedSha256;
    } else {
      if (!params.imagePath || !params.admittedSha256) {
        throw Error('Hardware intent requires explicit admitted imagePath and admittedSha256');
      }
      if (params.admittedSha256 !== APPROVED_HARDWARE_DIGESTS[params.image]) {
        throw Error(`Hardware digest ${params.admittedSha256} does not match approved ${params.image} digest`);
      }
      imagePath = params.imagePath;
      admittedSha256 = params.admittedSha256;
    }
  }
  if (!SHA256_RE.test(admittedSha256)) {
    throw Error(`Invalid admittedSha256: ${admittedSha256}`);
  }
  return {
    jobId,
    recipe: 'ble.adv',
    expectedName: params.expectedName,
    image: params.image,
    imagePath,
    admittedSha256,
    expectedSource: params.source,
    benchId: params.profile.benchId,
    ...(build ? { build } : {}),
  };
}

function assertBoardsMatch(boards: BenchBoards, profile: BenchProfile): void {
  if (
    boards.benchId !== profile.benchId ||
    boards.dutSerialId !== profile.dutSerialId ||
    boards.instrumentSerialId !== profile.instrumentSerialId ||
    boards.dutAddress !== profile.dutAddress
  ) {
    throw Error(
      `Board identity mismatch: got benchId=${boards.benchId} dut=${boards.dutSerialId}/${boards.dutAddress} instrument=${boards.instrumentSerialId}`,
    );
  }
}

function assertCaptureValid(capture: BenchCapture, profile: BenchProfile): void {
  if (capture.durationMs !== profile.windowMs) {
    throw Error(`Capture window durationMs ${capture.durationMs} does not match expected ${profile.windowMs}`);
  }
  if (!Number.isFinite(Date.parse(capture.startedAt))) {
    throw Error(`Invalid capture startedAt timestamp: ${capture.startedAt}`);
  }
  for (let i = 0; i < capture.primaryPackets.length; i++) {
    const packet = capture.primaryPackets[i];
    if (packet.advertiser !== profile.dutAddress) {
      throw Error(`Packet ${i} advertiser ${packet.advertiser} does not match DUT address ${profile.dutAddress}`);
    }
    if (packet.offsetMs < 0 || packet.offsetMs >= capture.durationMs) {
      throw Error(
        `Packet ${i} offsetMs ${packet.offsetMs} falls outside [0, ${capture.durationMs})`,
      );
    }
  }
}

export function parseHealth(record: unknown, profile: BenchProfile): BenchHealthRecord {
  const validated = validateAgainstSchema(record);
  if (validated.command !== 'health') {
    throw Error(`Expected health record, got command=${validated.command}`);
  }
  if (validated.source !== profile.source) {
    throw Error(`Health source ${validated.source} does not match expected ${profile.source}`);
  }
  if (validated.benchId !== profile.benchId) {
    throw Error(`Health benchId ${validated.benchId} does not match expected ${profile.benchId}`);
  }
  return validated;
}

export function parseBuild(record: unknown, expectedBase?: string, expectedDiffSha256?: string): BenchBuildRecord {
  const validated = validateAgainstSchema(record);
  if (validated.command !== 'build') {
    throw Error(`Expected build record, got command=${validated.command}`);
  }
  if (expectedBase !== undefined && validated.base !== expectedBase) {
    throw Error(`Build base ${validated.base} does not match expected ${expectedBase}`);
  }
  if (expectedDiffSha256 !== undefined && validated.diffSha256 !== expectedDiffSha256) {
    throw Error(`Build diffSha256 ${validated.diffSha256} does not match expected ${expectedDiffSha256}`);
  }
  return validated;
}

export function parseCount(record: unknown): BenchCountRecord {
  const validated = validateAgainstSchema(record);
  if (validated.command !== 'count') {
    throw Error(`Expected count record, got command=${validated.command}`);
  }
  if (!Number.isFinite(Date.parse(validated.since))) {
    throw Error(`Invalid count since timestamp: ${validated.since}`);
  }
  return validated;
}

export function parseRun(record: unknown, intent: BenchIntent, profile: BenchProfile): BenchRunRecord {
  if (intent.expectedSource !== profile.source) {
    throw Error(`Intent source ${intent.expectedSource} does not match profile source ${profile.source}`);
  }
  if (intent.benchId !== profile.benchId) {
    throw Error(`Intent benchId ${intent.benchId} does not match profile benchId ${profile.benchId}`);
  }
  const validated = validateAgainstSchema(record);
  if (validated.command !== 'run') {
    throw Error(`Expected run record, got command=${validated.command}`);
  }
  if (validated.source !== intent.expectedSource) {
    throw Error(`Run source ${validated.source} does not match expected ${intent.expectedSource}`);
  }
  if (validated.jobId !== intent.jobId) {
    throw Error(`Run jobId ${validated.jobId} does not match intent jobId ${intent.jobId}`);
  }
  if (validated.recipe !== intent.recipe) {
    throw Error(`Run recipe ${validated.recipe} does not match intent recipe ${intent.recipe}`);
  }
  if (validated.expectedName !== intent.expectedName) {
    throw Error(`Run expectedName ${validated.expectedName} does not match intent expectedName ${intent.expectedName}`);
  }

  if (validated.outcome === 'BUSY') {
    return validated;
  }

  if (validated.flashedSha256 !== undefined && validated.flashedSha256 !== intent.admittedSha256) {
    throw Error(
      `Run flashedSha256 ${validated.flashedSha256} does not match admittedSha256 ${intent.admittedSha256}`,
    );
  }
  if (validated.boards !== undefined) {
    assertBoardsMatch(validated.boards, profile);
  }

  if (validated.outcome === 'PASS' || validated.outcome === 'FAIL') {
    if (validated.control.goldenBeaconSeen !== true) {
      throw Error('Measurement record requires control.goldenBeaconSeen === true');
    }
    assertCaptureValid(validated.capture, profile);
    return validated;
  }

  if (validated.capture !== undefined) {
    assertCaptureValid(validated.capture, profile);
  }
  return validated;
}
