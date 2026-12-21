/**
 * Release assembly and baseline packages on the browser side.
 *
 * One table decides the route, the role and the exact body keys for the four
 * writes (assemble a release, draft a baseline, freeze it, retire it), so the
 * form, the proxy and the executor cannot drift. Nothing here decides who may
 * write — the backend does, and the page only forwards the attempt.
 */
export type AssemblyOperation =
  | 'assemble-release'
  | 'baseline-create'
  | 'baseline-freeze'
  | 'baseline-retire';

export type ManifestRule = Readonly<{
  recipient_type: string;
  purpose: string;
  decision: string;
  recipient_code: string | null;
}>;

export type ManifestItem = Readonly<{
  component_code: string;
  component_version: string | null;
  delta_type: 'ADDED';
  filename: string;
  artifact_type: string;
  storage_reference: string;
  sha256: string | null;
  controlled: boolean;
  classification: string;
  distribution_level: string;
  ai_access_policy: string;
  file_size: number | null;
  rules: readonly ManifestRule[];
}>;

export type AssemblyBody = Readonly<{
  request_id: string;
  actor_name: string;
  reason: string;
  release_type?: 'STANDARD' | 'APPLICATION';
  version?: string;
  software_id?: string;
  name?: string;
  project_id?: string | null;
  standard_base_release_id?: string | null;
  baseline_package_id?: string | null;
  release_notes?: string | null;
  source_standard_release_id?: string | null;
  items?: readonly ManifestItem[] | null;
}>;

export type AssemblyCommand = Readonly<{
  operation: AssemblyOperation;
  target: string;
  body: AssemblyBody;
}>;

export type AssemblyReceipt = Readonly<{
  operation: AssemblyOperation;
  request_id: string;
  reference: string;
  status: string;
  created: boolean;
  audit_event_no: string;
  /** The page that shows the recorded row: the release or the baseline. */
  resource: string;
  details: readonly Readonly<{label: string; value: string}>[];
}>;

export type AssemblyField = Readonly<{
  key: string;
  label: string;
  max: number;
  multiline?: boolean;
  optional?: boolean;
  choices?: readonly string[];
}>;

type Definition = Readonly<{
  role: string;
  label: string;
  description: string;
  path: (target: string) => string;
  target: boolean;
  targetLabel: string;
  manifest: 'inline' | 'source' | 'none';
  fields: readonly AssemblyField[];
  bodyKeys: readonly string[];
  auditPrefix: string;
}>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const zeroUuid = '00000000-0000-0000-0000-000000000000';
const digest = /^[0-9a-f]{64}$/;
const baselineNo = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,49}$/;
const CLASSIFICATIONS: readonly string[] = Object.freeze(['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'STRICTLY_CONFIDENTIAL']);
const DISTRIBUTION_LEVELS: readonly string[] = Object.freeze(['INTERNAL_ONLY', 'CONTROLLED_EXTERNAL', 'EXTERNAL']);
const AI_POLICIES: readonly string[] = Object.freeze(['DENY', 'LOCAL_ONLY', 'PRIVATE_AI', 'EXTERNAL_AI_ALLOWED']);
const ITEM_KEYS: readonly string[] = Object.freeze(['component_code', 'component_version', 'delta_type', 'filename',
  'artifact_type', 'storage_reference', 'sha256', 'controlled', 'classification', 'distribution_level',
  'ai_access_policy', 'file_size', 'rules']);
const RULE_KEYS: readonly string[] = Object.freeze(['recipient_type', 'purpose', 'decision', 'recipient_code']);

export const assemblyDefinitions: Readonly<Record<AssemblyOperation, Definition>> = Object.freeze({
  'assemble-release': {
    role: 'SOFTWARE_MAINTAINER', label: 'Assemble a release',
    description: 'Create the release and freeze its first snapshot in one transaction, from an inline manifest or a frozen baseline package. An application release also needs the contributor role on its project.',
    path: () => '/api/v1/releases/assembly',
    target: false, targetLabel: '',
    manifest: 'inline',
    fields: [
      {key: 'release_type', label: 'Release type', max: 20, choices: ['STANDARD', 'APPLICATION']},
      {key: 'version', label: 'Release version', max: 100},
      {key: 'software_id', label: 'Software UUID', max: 36},
      {key: 'project_id', label: 'Project UUID', max: 36, optional: true},
      {key: 'standard_base_release_id', label: 'Standard base release UUID', max: 36, optional: true},
      {key: 'baseline_package_id', label: 'Baseline package UUID', max: 36, optional: true},
      {key: 'release_notes', label: 'Release notes', max: 4000, optional: true, multiline: true},
    ],
    bodyKeys: ['request_id', 'actor_name', 'reason', 'release_type', 'version', 'software_id', 'project_id',
      'standard_base_release_id', 'baseline_package_id', 'release_notes', 'items'],
    auditPrefix: 'EVT-RASM-',
  },
  'baseline-create': {
    role: 'SOFTWARE_MAINTAINER', label: 'Draft a baseline package',
    description: 'A baseline is a reusable manifest template: declare its items, or copy the latest frozen manifest of a standard release. It becomes usable only after it is frozen.',
    path: () => '/api/v1/baselines',
    target: false, targetLabel: '',
    manifest: 'source',
    fields: [
      {key: 'software_id', label: 'Software UUID', max: 36},
      {key: 'name', label: 'Baseline name', max: 200},
      {key: 'source_standard_release_id', label: 'Source standard release UUID', max: 36, optional: true},
    ],
    bodyKeys: ['request_id', 'actor_name', 'reason', 'software_id', 'name', 'source_standard_release_id', 'items'],
    auditPrefix: 'EVT-BL-CREATE-',
  },
  'baseline-freeze': {
    role: 'SOFTWARE_MAINTAINER', label: 'Freeze the baseline package',
    description: 'Fix the baseline digest. After this the template can be copied into releases, never edited.',
    path: target => `/api/v1/baselines/${encodeURIComponent(target)}/freeze`,
    target: true, targetLabel: 'Baseline number',
    manifest: 'none', fields: [],
    bodyKeys: ['request_id', 'actor_name', 'reason'],
    auditPrefix: 'EVT-BL-FREEZE-',
  },
  'baseline-retire': {
    role: 'SOFTWARE_MAINTAINER', label: 'Retire the baseline package',
    description: 'Withdraw a frozen baseline from further use. Releases that already copied it keep their record.',
    path: target => `/api/v1/baselines/${encodeURIComponent(target)}/retire`,
    target: true, targetLabel: 'Baseline number',
    manifest: 'none', fields: [],
    bodyKeys: ['request_id', 'actor_name', 'reason'],
    auditPrefix: 'EVT-BL-RETIRE-',
  },
});

export function isAssemblyOperation(value: unknown): value is AssemblyOperation {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(assemblyDefinitions, value);
}

/** Free text as a form sends it: trimmed later, no control characters, bounded. */
const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max &&
  !/[\u0000-\u001f\u007f]/.test(value);

/** Manifest text is canonical: no surrounding whitespace, no control characters, bounded. */
const canonical = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value === value.trim() && value.length <= max &&
  !/[\u0000-\u001f\u007f]/.test(value);

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

function subsetKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every(key => keys.includes(key));
}

function parseRule(value: unknown): ManifestRule | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const rule = value as Record<string, unknown>;
  if (!subsetKeys(rule, RULE_KEYS)) return null;
  const recipientType = rule.recipient_type, purpose = rule.purpose, decision = rule.decision;
  if (!canonical(recipientType, 50) || !canonical(purpose, 50) || !canonical(decision, 30)) return null;
  const recipientCode = rule.recipient_code;
  if (recipientCode !== undefined && recipientCode !== null && !canonical(recipientCode, 80)) return null;
  return Object.freeze({recipient_type: recipientType, purpose, decision,
    recipient_code: recipientCode === undefined || recipientCode === null ? null : recipientCode});
}

function parseItem(value: unknown): ManifestItem | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  if (!subsetKeys(item, ITEM_KEYS)) return null;
  const componentCode = item.component_code, filename = item.filename;
  const artifactType = item.artifact_type, storageReference = item.storage_reference;
  if (!canonical(componentCode, 80) || !canonical(filename, 255) ||
      !canonical(artifactType, 80) || !canonical(storageReference, 1000)) return null;
  const version = item.component_version;
  if (version !== undefined && version !== null && !canonical(version, 100)) return null;
  if (item.delta_type !== undefined && item.delta_type !== 'ADDED') return null;
  const sha = item.sha256;
  if (sha !== undefined && sha !== null && (typeof sha !== 'string' || !digest.test(sha))) return null;
  const controlled = item.controlled;
  if (controlled !== undefined && typeof controlled !== 'boolean') return null;
  const classification = item.classification, distribution = item.distribution_level;
  const aiPolicy = item.ai_access_policy;
  if (typeof classification !== 'string' || !CLASSIFICATIONS.includes(classification)) return null;
  if (typeof distribution !== 'string' || !DISTRIBUTION_LEVELS.includes(distribution)) return null;
  if (typeof aiPolicy !== 'string' || !AI_POLICIES.includes(aiPolicy)) return null;
  const size = item.file_size;
  if (size !== undefined && size !== null &&
      (typeof size !== 'number' || !Number.isInteger(size) || size < 0)) return null;
  const rawRules = item.rules;
  if (rawRules !== undefined && !Array.isArray(rawRules)) return null;
  const rules: ManifestRule[] = [];
  const identities = new Set<string>();
  for (const raw of rawRules ?? []) {
    const rule = parseRule(raw);
    if (!rule) return null;
    const identity = `${rule.recipient_type}\u0000${rule.purpose}\u0000${rule.recipient_code ?? ''}`;
    if (identities.has(identity)) return null;
    identities.add(identity);
    rules.push(rule);
  }
  return Object.freeze({
    component_code: componentCode, component_version: version === undefined ? null : version as string | null,
    delta_type: 'ADDED' as const, filename, artifact_type: artifactType, storage_reference: storageReference,
    sha256: sha === undefined ? null : sha as string | null,
    controlled: controlled === undefined ? true : controlled as boolean,
    classification, distribution_level: distribution, ai_access_policy: aiPolicy,
    file_size: size === undefined ? null : size as number | null, rules: Object.freeze(rules),
  });
}

/** Parse the inline manifest; anything outside the closed item shape is rejected whole. */
export function parseManifestItems(value: unknown): readonly ManifestItem[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 200) return null;
  const items: ManifestItem[] = [];
  for (const raw of value) {
    const item = parseItem(raw);
    if (!item) return null;
    items.push(item);
  }
  return Object.freeze(items);
}

/** Parse an untrusted command; anything outside the fixed table is rejected whole. */
export function parseAssemblyCommand(value: unknown): AssemblyCommand | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const command = value as Record<string, unknown>;
  if (!exactKeys(command, ['operation', 'target', 'body'])) return null;
  if (!isAssemblyOperation(command.operation)) return null;
  const operation = command.operation;
  const definition = assemblyDefinitions[operation];
  if (typeof command.target !== 'string') return null;
  let target = command.target;
  if (definition.target) {
    target = target.trim();
    if (!baselineNo.test(target)) return null;
  } else if (target !== '') return null;
  const body = command.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const fields = body as Record<string, unknown>;
  if (!exactKeys(fields, definition.bodyKeys)) return null;
  const requestId = fields.request_id;
  if (typeof requestId !== 'string' || !uuid.test(requestId) || requestId === zeroUuid) return null;
  if (!text(fields.actor_name, 120) || !text(fields.reason, 4000)) return null;
  const normalized: Record<string, unknown> = {
    request_id: requestId, actor_name: fields.actor_name.trim(), reason: fields.reason.trim(),
  };
  for (const field of definition.fields) {
    const raw = fields[field.key];
    if (raw === null) {
      if (field.optional !== true) return null;
      normalized[field.key] = null;
      continue;
    }
    if (!text(raw, field.max)) return null;
    const trimmed = raw.trim();
    if (field.choices) {
      if (!field.choices.includes(trimmed)) return null;
      normalized[field.key] = trimmed;
      continue;
    }
    if (field.key.endsWith('_id')) {
      const lowered = trimmed.toLowerCase();
      if (!uuid.test(lowered) || lowered === zeroUuid) return null;
      normalized[field.key] = lowered;
      continue;
    }
    normalized[field.key] = trimmed;
  }
  if (definition.manifest !== 'none') {
    const declared = fields.items;
    const items = declared === null ? null : parseManifestItems(declared);
    if (declared !== null && !items) return null;
    normalized.items = items;
    if (definition.manifest === 'inline') {
      const baseline = fields.baseline_package_id === null ? null : normalized.baseline_package_id;
      if ((items !== null) === (baseline !== null)) return null; // exactly one manifest source
      if (normalized.release_type === 'STANDARD') {
        // A standard release belongs to no customer project and has no base release.
        if (normalized.project_id !== null || normalized.standard_base_release_id !== null) return null;
      } else if (normalized.project_id === null) return null;
    } else {
      const source = fields.source_standard_release_id === null ? null : normalized.source_standard_release_id;
      if ((items !== null) === (source !== null)) return null;
    }
  }
  return Object.freeze({operation, target, body: Object.freeze(normalized) as AssemblyBody});
}

export function assemblyPath(command: AssemblyCommand): string {
  return assemblyDefinitions[command.operation].path(command.target);
}

/** The audit number the backend derives from the request id, for a later lookup. */
export function assemblyAuditEventNo(command: AssemblyCommand): string {
  return assemblyDefinitions[command.operation].auditPrefix + command.body.request_id.replaceAll('-', '');
}

const hex = (value: unknown): value is string => typeof value === 'string' && digest.test(value);
const label = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= 200 && !/[\u0000-\u001f\u007f]/.test(value);
const count = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;

/** A malformed success body is inconclusive, never a confirmed creation. */
export function projectAssemblyReceipt(value: unknown, command: AssemblyCommand): AssemblyReceipt | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const operation = command.operation;
  if (body.request_id !== command.body.request_id) return null;
  if (typeof body.audit_event_no !== 'string' || body.audit_event_no !== assemblyAuditEventNo(command)) return null;
  if (typeof body.created !== 'boolean' || !label(body.status)) return null;
  const details: {label: string; value: string}[] = [];
  let reference: string, resource: string;
  if (operation === 'assemble-release') {
    if (typeof body.release_id !== 'string' || !uuid.test(body.release_id)) return null;
    if (body.version !== command.body.version) return null;
    if (!label(body.snapshot_no) || !hex(body.content_hash) || !count(body.artifact_count)) return null;
    if (!hex(body.manifest_hash)) return null;
    if (body.manifest_source !== 'INLINE' && body.manifest_source !== 'BASELINE') return null;
    const used = body.baseline_no;
    if (body.manifest_source === 'BASELINE') {
      if (typeof used !== 'string' || !baselineNo.test(used) || command.body.baseline_package_id === null) return null;
      if (body.baseline_content_hash !== null && !hex(body.baseline_content_hash)) return null;
    } else if (used !== null || body.baseline_content_hash !== null || command.body.baseline_package_id !== null) {
      return null;
    }
    reference = command.body.version as string;
    resource = `/releases/${command.body.release_type === 'APPLICATION' ? 'application' : 'standard'}/${body.release_id}`;
    details.push({label: 'Release ID', value: body.release_id});
    details.push({label: 'Snapshot number', value: body.snapshot_no});
    details.push({label: 'Content hash', value: body.content_hash});
    details.push({label: 'Artifact count', value: String(body.artifact_count)});
    details.push({label: 'Manifest source', value: body.manifest_source});
    if (typeof used === 'string') details.push({label: 'Baseline number', value: used});
    details.push({label: 'Manifest hash', value: body.manifest_hash});
  } else if (operation === 'baseline-create') {
    if (typeof body.baseline_id !== 'string' || !uuid.test(body.baseline_id)) return null;
    if (typeof body.baseline_no !== 'string' || !baselineNo.test(body.baseline_no)) return null;
    if (body.name !== command.body.name || body.software_id !== command.body.software_id) return null;
    if (!count(body.item_count)) return null;
    if (body.content_hash !== null && !hex(body.content_hash)) return null;
    if (body.source_standard_release_id !== command.body.source_standard_release_id) return null;
    reference = body.baseline_no;
    resource = `/baselines/${encodeURIComponent(body.baseline_no)}`;
    details.push({label: 'Baseline ID', value: body.baseline_id});
    details.push({label: 'Item count', value: String(body.item_count)});
    if (typeof body.content_hash === 'string') details.push({label: 'Content hash', value: body.content_hash});
    if (typeof body.source_standard_release_id === 'string') {
      details.push({label: 'Source standard release', value: body.source_standard_release_id});
    }
  } else {
    const expected = operation === 'baseline-freeze' ? 'FROZEN' : 'RETIRED';
    if (typeof body.baseline_id !== 'string' || !uuid.test(body.baseline_id)) return null;
    if (body.baseline_no !== command.target || body.status !== expected) return null;
    if (!count(body.item_count) || !hex(body.content_hash)) return null;
    reference = command.target;
    resource = `/baselines/${encodeURIComponent(command.target)}`;
    details.push({label: 'Baseline ID', value: body.baseline_id});
    details.push({label: 'Item count', value: String(body.item_count)});
    details.push({label: 'Content hash', value: body.content_hash});
  }
  return Object.freeze({operation, request_id: command.body.request_id, reference, status: body.status,
    created: body.created, audit_event_no: body.audit_event_no, resource,
    details: Object.freeze(details.map(detail => Object.freeze(detail)))});
}

/** Validate the receipt exactly as the proxy returns it, before the page claims success. */
export function readAssemblyReceipt(value: unknown): AssemblyReceipt | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (!isAssemblyOperation(body.operation)) return null;
  if (typeof body.request_id !== 'string' || typeof body.reference !== 'string' || typeof body.status !== 'string') return null;
  if (typeof body.created !== 'boolean' || typeof body.audit_event_no !== 'string') return null;
  if (typeof body.resource !== 'string' ||
      !/^\/(?:releases\/(?:standard|application)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|baselines\/[A-Za-z0-9][A-Za-z0-9._:-]{0,49})$/.test(body.resource)) return null;
  if (!Array.isArray(body.details)) return null;
  const details: {label: string; value: string}[] = [];
  for (const raw of body.details) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const detail = raw as Record<string, unknown>;
    if (!label(detail.label) || typeof detail.value !== 'string') return null;
    details.push({label: detail.label, value: detail.value});
  }
  return Object.freeze({operation: body.operation, request_id: body.request_id, reference: body.reference,
    status: body.status, created: body.created, audit_event_no: body.audit_event_no, resource: body.resource,
    details: Object.freeze(details.map(detail => Object.freeze(detail)))});
}