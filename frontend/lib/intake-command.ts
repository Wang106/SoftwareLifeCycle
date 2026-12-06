/**
 * The three objects that had no browser entry point at all: a customer, a project
 * and a change request draft.
 *
 * One table decides the route, the role, the exact body keys and the form fields,
 * so the form, the proxy and the executor cannot drift. Nothing here decides who
 * may write — the backend does, and the page only forwards the attempt.
 */
export type IntakeOperation = 'create-customer' | 'create-project' | 'create-change';

export type IntakeCommand = Readonly<{
  operation: IntakeOperation;
  body: Readonly<Record<string, string | null>>;
}>;

export type IntakeField = Readonly<{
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
  path: string;
  fields: readonly IntakeField[];
  echo: string;
  echoLabel: string;
}>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const code = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export const intakeDefinitions: Readonly<Record<IntakeOperation, Definition>> = Object.freeze({
  'create-customer': {
    role: 'PROJECT_ADMIN', label: 'Create a customer',
    description: 'A customer is the top of the organization tree. Everything else points at it.',
    path: '/api/v1/customers',
    fields: [
      {key: 'code', label: 'Customer code', max: 50},
      {key: 'name', label: 'Customer name', max: 200},
      {key: 'region', label: 'Region', max: 10, optional: true,
        choices: ['APAC', 'EUROPE', 'AMERICAS', 'OTHER']},
    ],
    echo: 'code', echoLabel: 'Customer code',
  },
  'create-project': {
    role: 'PROJECT_ADMIN', label: 'Create a project',
    description: 'A project belongs to exactly one customer. A project administrator may only add one inside its own customer.',
    path: '/api/v1/projects',
    fields: [
      {key: 'customer_id', label: 'Customer UUID', max: 36},
      {key: 'project_code', label: 'Project code', max: 50},
      {key: 'name', label: 'Project name', max: 200},
      {key: 'vehicle_platform', label: 'Vehicle platform', max: 200, optional: true},
    ],
    echo: 'project_code', echoLabel: 'Project code',
  },
  'create-change': {
    role: 'CHANGE_REQUESTER', label: 'Draft a change request',
    description: 'The draft is the start of the change chain; the closing step reads this event back to refuse self-closing.',
    path: '/api/v1/changes',
    fields: [
      {key: 'request_no', label: 'Change request number', max: 50},
      {key: 'title', label: 'Title', max: 240},
      {key: 'source', label: 'Source', max: 20,
        choices: ['CUSTOMER', 'INTERNAL', 'FIELD', 'AUDIT']},
      {key: 'scope', label: 'Scope', max: 20, choices: ['PROJECT', 'PLATFORM']},
      {key: 'change_type', label: 'Change type', max: 40,
        choices: ['FIX', 'FEATURE', 'PERFORMANCE', 'COMPATIBILITY', 'DOCUMENTATION']},
      {key: 'software_id', label: 'Software UUID', max: 36},
      {key: 'project_id', label: 'Project UUID', max: 36},
      {key: 'customer_id', label: 'Customer UUID', max: 36, optional: true},
      {key: 'background', label: 'Background', max: 4000, optional: true, multiline: true},
      {key: 'requirement', label: 'Requirement', max: 4000, optional: true, multiline: true},
    ],
    echo: 'change_no', echoLabel: 'Change request number',
  },
});

export function isIntakeOperation(value: unknown): value is IntakeOperation {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(intakeDefinitions, value);
}

export function intakeBodyKeys(operation: IntakeOperation): readonly string[] {
  const definition = intakeDefinitions[operation];
  return ['request_id', 'actor_name', 'reason', ...definition.fields.map(field => field.key)];
}

const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max &&
  !/[\u0000-\u001f\u007f]/.test(value);

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

function validField(field: IntakeField, value: unknown): boolean {
  if (value === null) return field.optional === true;
  if (!text(value, field.max)) return false;
  if (field.choices) return field.choices.includes(value.trim());
  if (field.key.endsWith('_id')) return uuid.test(value.trim().toLowerCase());
  if (field.key === 'code' || field.key === 'project_code' || field.key === 'request_no') {
    return code.test(value.trim());
  }
  return true;
}

/** Parse an untrusted command; anything outside the fixed table is rejected whole. */
export function parseIntakeCommand(value: unknown): IntakeCommand | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const command = value as Record<string, unknown>;
  if (!exactKeys(command, ['operation', 'body'])) return null;
  if (!isIntakeOperation(command.operation)) return null;
  const definition = intakeDefinitions[command.operation];
  const body = command.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const fields = body as Record<string, unknown>;
  if (!exactKeys(fields, intakeBodyKeys(command.operation))) return null;
  if (typeof fields.request_id !== 'string' || !uuid.test(fields.request_id)) return null;
  if (!text(fields.actor_name, 120) || !text(fields.reason, 4000)) return null;
  for (const field of definition.fields) {
    if (!validField(field, fields[field.key])) return null;
  }
  const normalized: Record<string, string | null> = {};
  for (const key of intakeBodyKeys(command.operation)) {
    const raw = fields[key];
    normalized[key] = raw === null ? null : String(raw).trim();
  }
  return Object.freeze({operation: command.operation, body: Object.freeze(normalized)});
}

export function intakePath(command: IntakeCommand): string {
  return intakeDefinitions[command.operation].path;
}

/** A malformed success body is inconclusive, never a confirmed creation. */
export function projectIntakeReceipt(value: unknown, command: IntakeCommand):
  Readonly<{ operation: IntakeOperation; reference: string; status: string; created: boolean }> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const definition = intakeDefinitions[command.operation];
  const echoed = body[definition.echo];
  if (typeof echoed !== 'string' || !echoed.trim()) return null;
  const sent = command.body[definition.echo];
  if (sent && echoed.toLowerCase() !== sent.toLowerCase()) return null;
  if (typeof body.status !== 'string' || !body.status.trim()) return null;
  if (typeof body.created !== 'boolean') return null;
  return Object.freeze({operation: command.operation, reference: echoed,
    status: body.status, created: body.created});
}

/** The audit number the backend derives from the request id, for a later lookup. */
export function intakeAuditEventNo(command: IntakeCommand): string {
  const prefix: Record<IntakeOperation, string> = {
    'create-customer': 'EVT-CUST-CREATE-',
    'create-project': 'EVT-PROJ-CREATE-',
    'create-change': 'EVT-SCR-CREATE-',
  };
  return prefix[command.operation] + (command.body.request_id ?? '').replaceAll('-', '');
}
