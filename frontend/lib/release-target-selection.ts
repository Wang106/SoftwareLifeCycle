/** Created-release choices for Freeze Snapshot preparation.

GET /api/v1/releases is a retired compatibility read. The current lists are
/api/v1/release-catalog/application and /api/v1/release-catalog/standard.
Selection fills a Release UUID only; it is not snapshot permission.
*/

export type ReleaseKind = 'application' | 'standard';
export type ReleaseTargetQuery = Readonly<{ kind: ReleaseKind; limit: number; offset: number }>;
export type ReleaseChoice = Readonly<{
  id: string;
  version: string;
  releaseType: 'APPLICATION' | 'STANDARD';
  product: string;
  status: string;
}>;
export type ReleaseCatalogPage = Readonly<{ items: readonly ReleaseChoice[]; nextOffset: number | null; total: number }>;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const releaseNotRecorded = 'Not recorded';

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function exactFields(value: Record<string, unknown>, names: readonly string[]): boolean {
  return Object.keys(value).length === names.length && names.every(name => Object.prototype.hasOwnProperty.call(value, name));
}
function integer(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : null;
}
function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string' || value.length < 1 || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) return null;
  return value;
}
function optionalText(value: unknown, max: number): string | null | undefined {
  if (value === null) return null;
  const parsed = text(value, max);
  return parsed === null ? undefined : parsed;
}
function uuid(value: unknown): string | null {
  return typeof value === 'string' && uuidPattern.test(value) ? value.toLowerCase() : null;
}
function named(value: unknown, codeMax: number, nameMax: number): { code: string; name: string } | null | undefined {
  if (value === null) return null;
  const row = record(value);
  if (!row || !exactFields(row, ['code', 'name'])) return undefined;
  const code = text(row.code, codeMax), name = text(row.name, nameMax);
  if (!code || !name) return undefined;
  return { code, name };
}

export function parseReleaseTargetQuery(params: URLSearchParams): ReleaseTargetQuery | null {
  if (params.getAll('kind').length !== 1 || params.getAll('limit').length !== 1 || params.getAll('offset').length !== 1) return null;
  for (const key of params.keys()) if (key !== 'kind' && key !== 'limit' && key !== 'offset') return null;
  const kind = params.get('kind');
  const limit = Number(params.get('limit')), offset = Number(params.get('offset'));
  if ((kind !== 'application' && kind !== 'standard') || !Number.isInteger(limit) || limit < 1 || limit > 100 ||
      !Number.isInteger(offset) || offset < 0 || offset > 100000) return null;
  return { kind, limit, offset };
}

export function parseReleaseCatalogPage(value: unknown, query: ReleaseTargetQuery): ReleaseCatalogPage | null {
  const page = record(value);
  if (!page || !exactFields(page, ['kind', 'total', 'limit', 'offset', 'next_offset', 'items'])) return null;
  const total = integer(page.total, 0, Number.MAX_SAFE_INTEGER);
  if (page.kind !== query.kind || page.limit !== query.limit || page.offset !== query.offset || total === null || !Array.isArray(page.items)) return null;
  const nextOffset = page.next_offset === null ? null : integer(page.next_offset, 0, 100000);
  if (page.next_offset !== null && nextOffset === null) return null;
  if (page.items.length > query.limit) return null;
  if (query.offset > total) {
    if (page.items.length !== 0 || nextOffset !== null) return null;
  } else if (nextOffset === null) {
    if (query.offset + page.items.length !== total) return null;
  } else if (page.items.length !== query.limit || nextOffset !== query.offset + query.limit || nextOffset >= total) return null;
  const releaseType = query.kind === 'application' ? 'APPLICATION' : 'STANDARD';
  const seen = new Set<string>();
  const items: ReleaseChoice[] = [];
  for (const raw of page.items) {
    const row = record(raw);
    const fields = query.kind === 'application'
      ? ['id', 'version', 'status', 'customer', 'project', 'base_id', 'base_version', 'snapshot_no']
      : ['id', 'version', 'status', 'software', 'supplier'];
    if (!row || !exactFields(row, fields)) return null;
    const id = uuid(row.id), version = text(row.version, 100), status = text(row.status, 30);
    if (!id || seen.has(id) || !version || !status) return null;
    let product = releaseNotRecorded;
    if (query.kind === 'standard') {
      const software = named(row.software, 50, 200), supplier = named(row.supplier, 50, 200);
      if (software === undefined || supplier === undefined) return null;
      if (software) product = `${software.name} / ${software.code}`;
    } else {
      const customer = optionalText(row.customer, 200), project = optionalText(row.project, 200);
      const baseVersion = optionalText(row.base_version, 100), snapshotNo = optionalText(row.snapshot_no, 80);
      const baseId = row.base_id === null ? null : uuid(row.base_id);
      if (customer === undefined || project === undefined || baseVersion === undefined || snapshotNo === undefined || (row.base_id !== null && baseId === null)) return null;
      const parts = [customer, project].filter((part): part is string => part !== null);
      if (parts.length) product = parts.join(' / ');
    }
    seen.add(id);
    items.push(Object.freeze({ id, version, releaseType, product, status }));
  }
  return Object.freeze({ items: Object.freeze(items), nextOffset, total });
}

export function compareReleaseChoices(left: ReleaseChoice, right: ReleaseChoice): number {
  if (left.version !== right.version) return left.version < right.version ? -1 : 1;
  if (left.releaseType !== right.releaseType) return left.releaseType < right.releaseType ? -1 : 1;
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}
