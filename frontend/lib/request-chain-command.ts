/**
 * The five transitions that close an application request chain.
 *
 * One table decides the route, the role and the exact body keys, so the browser,
 * the proxy and the executor cannot drift from each other. Every value is checked
 * here before anything is sent; the page never claims a role it cannot prove — the
 * backend decides that and this module only forwards the attempt.
 */
export type ChainOperation =
  | 'change-close'
  | 'test-receive'
  | 'test-close'
  | 'release-effect'
  | 'authorization-receipt';

export type ChainCommand = Readonly<{
  operation: ChainOperation;
  target: string;
  body: Readonly<Record<string, string | null>>;
}>;

type Definition = Readonly<{
  role: string;
  label: string;
  path: (target: string) => string;
  bodyKeys: readonly string[];
  optionalKeys: readonly string[];
  targetPattern: RegExp;
  targetLabel: string;
  echo: string;
}>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const number = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,49}$/;

export const chainDefinitions: Readonly<Record<ChainOperation, Definition>> = Object.freeze({
  'change-close': {
    role: 'CHANGE_CLOSER', label: 'Close the change request',
    path: target => `/api/v1/changes/${encodeURIComponent(target)}/close`,
    bodyKeys: ['request_id', 'actor_name', 'reason'], optionalKeys: [],
    targetPattern: number, targetLabel: 'Change request number', echo: 'change_no',
  },
  'test-receive': {
    role: 'TEST_OWNER', label: 'Receive the test release',
    path: target => `/api/v1/testing/releases/${encodeURIComponent(target)}/receive`,
    bodyKeys: ['request_id', 'actor_name', 'reason'], optionalKeys: [],
    targetPattern: number, targetLabel: 'Test release number', echo: 'test_release_no',
  },
  'test-close': {
    role: 'TEST_OWNER', label: 'Close the test release',
    path: target => `/api/v1/testing/releases/${encodeURIComponent(target)}/close`,
    bodyKeys: ['request_id', 'actor_name', 'reason'], optionalKeys: [],
    targetPattern: number, targetLabel: 'Test release number', echo: 'test_release_no',
  },
  'release-effect': {
    role: 'RELEASE_EFFECTOR', label: 'Make the release effective',
    path: target => `/api/v1/releases/${target}/effect`,
    bodyKeys: ['request_id', 'actor_name', 'reason', 'exception_reason'], optionalKeys: ['exception_reason'],
    targetPattern: uuid, targetLabel: 'Release UUID', echo: 'release_id',
  },
  'authorization-receipt': {
    role: 'PRODUCTION_RECORDER', label: 'Record line acceptance',
    path: target => `/api/v1/authorizations/${encodeURIComponent(target)}/receipt`,
    bodyKeys: ['request_id', 'actor_name', 'reason', 'on_behalf_of'], optionalKeys: [],
    targetPattern: number, targetLabel: 'Authorization number', echo: 'authorization_no',
  },
});

export function isChainOperation(value: unknown): value is ChainOperation {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(chainDefinitions, value);
}

const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max &&
  !/[\u0000-\u001f\u007f]/.test(value);

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  return actual.length === keys.length && actual.every((key, index) => key === [...keys].sort()[index]);
}

/** Parse an untrusted command; anything not in the fixed table is rejected whole. */
export function parseChainCommand(value: unknown): ChainCommand | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const command = value as Record<string, unknown>;
  if (!exactKeys(command, ['operation', 'target', 'body'])) return null;
  if (!isChainOperation(command.operation)) return null;
  const definition = chainDefinitions[command.operation];
  if (typeof command.target !== 'string') return null;
  const target = command.target.trim();
  if (!definition.targetPattern.test(command.operation === 'release-effect' ? target.toLowerCase() : target)) return null;
  const body = command.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const fields = body as Record<string, unknown>;
  if (!exactKeys(fields, definition.bodyKeys)) return null;
  if (typeof fields.request_id !== 'string' || !uuid.test(fields.request_id)) return null;
  if (!text(fields.actor_name, 120) || !text(fields.reason, 4000)) return null;
  for (const key of definition.optionalKeys) {
    if (key === 'exception_reason' && fields[key] !== null && !text(fields[key], 4000)) return null;
  }
  for (const key of definition.bodyKeys) {
    if (definition.optionalKeys.includes(key)) continue;
    if (key === 'request_id' || key === 'actor_name' || key === 'reason') continue;
    if (!text(fields[key], 200)) return null;
  }
  return Object.freeze({ operation: command.operation, target,
    body: Object.freeze({ ...fields } as Record<string, string | null>) });
}

export function chainPath(command: ChainCommand): string {
  const target = command.operation === 'release-effect' ? command.target.toLowerCase() : command.target;
  return chainDefinitions[command.operation].path(target);
}

/** A malformed success body is inconclusive, never a confirmed outcome. */
export function projectChainReceipt(value: unknown, command: ChainCommand):
  Readonly<{ operation: ChainOperation; target: string; status: string; applied: boolean }> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const echo = chainDefinitions[command.operation].echo;
  const echoed = body[echo];
  const expected = command.operation === 'release-effect' ? command.target.toLowerCase() : command.target;
  if (typeof echoed !== 'string' || echoed.toLowerCase() !== expected.toLowerCase()) return null;
  if (typeof body.status !== 'string' || !body.status.trim()) return null;
  if (typeof body.applied !== 'boolean') return null;
  return Object.freeze({ operation: command.operation, target: expected,
    status: body.status, applied: body.applied });
}

/** The audit number the backend derives from the request id, for a later lookup. */
export function chainAuditEventNo(command: ChainCommand): string {
  const requestId = command.body.request_id;
  const hex = (requestId ?? '').replaceAll('-', '');
  const prefix: Record<ChainOperation, string> = {
    'change-close': 'EVT-SCR-CLOSE-', 'test-receive': 'EVT-TR-RECEIVE-',
    'test-close': 'EVT-TR-CLOSE-', 'release-effect': 'EVT-REL-EFFECT-',
    'authorization-receipt': 'EVT-PA-RECEIPT-',
  };
  return prefix[command.operation] + hex;
}
