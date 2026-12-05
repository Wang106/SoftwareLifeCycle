/** Public project catalog choices for application-release preparation.

Submission stays behind the signed-in creation gate. This read only fills a
dropdown and accepts an explicit empty selection.
*/

export type ProjectOptionsQuery = Readonly<{ limit: number; offset: number }>;
export type ProjectChoice = Readonly<{ id: string; code: string; name: string; status: string }>;
export type ProjectOptionsPage = Readonly<{ items: readonly ProjectChoice[]; nextOffset: number | null; total: number }>;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const itemFields = ['id', 'code', 'name', 'status', 'vehicle_platform', 'customer_id', 'customer_code', 'customer_name', 'release_id', 'release_version', 'release_status', 'site_count'] as const;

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
  return text(value, max);
}
function uuid(value: unknown): string | null {
  return typeof value === 'string' && uuidPattern.test(value) ? value.toLowerCase() : null;
}

export function parseProjectOptionsQuery(params: URLSearchParams): ProjectOptionsQuery | null {
  if (params.getAll('kind').length !== 1 || params.getAll('limit').length !== 1 || params.getAll('offset').length !== 1) return null;
  for (const key of params.keys()) if (key !== 'kind' && key !== 'limit' && key !== 'offset') return null;
  const limit = Number(params.get('limit')), offset = Number(params.get('offset'));
  if (params.get('kind') !== 'project' || !Number.isInteger(limit) || limit < 1 || limit > 100 ||
      !Number.isInteger(offset) || offset < 0 || offset > 100000) return null;
  return { limit, offset };
}

export function parseProjectCatalog(value: unknown, query: ProjectOptionsQuery): ProjectOptionsPage | null {
  const page = record(value);
  if (!page || !exactFields(page, ['kind', 'total', 'limit', 'offset', 'next_offset', 'items'])) return null;
  const total = integer(page.total, 0, Number.MAX_SAFE_INTEGER);
  if (page.kind !== 'projects' || page.limit !== query.limit || page.offset !== query.offset || total === null || !Array.isArray(page.items)) return null;
  const nextOffset = page.next_offset === null ? null : integer(page.next_offset, 0, 100000);
  if (page.next_offset !== null && nextOffset === null) return null;
  if (page.items.length > query.limit) return null;
  if (query.offset > total) {
    if (page.items.length !== 0 || nextOffset !== null) return null;
  } else if (nextOffset === null) {
    if (query.offset + page.items.length !== total) return null;
  } else if (page.items.length !== query.limit || nextOffset !== query.offset + query.limit || nextOffset >= total) return null;
  const seen = new Set<string>();
  const items: ProjectChoice[] = [];
  for (const raw of page.items) {
    const row = record(raw);
    if (!row || !exactFields(row, itemFields)) return null;
    const id = uuid(row.id), code = text(row.code, 50), name = text(row.name, 200), status = text(row.status, 30);
    const siteCount = integer(row.site_count, 0, 1000000);
    if (!id || seen.has(id) || !code || !name || !status || siteCount === null) return null;
    if (optionalText(row.vehicle_platform, 200) === undefined || optionalText(row.customer_code, 50) === undefined ||
        optionalText(row.customer_name, 200) === undefined || optionalText(row.release_version, 100) === undefined ||
        optionalText(row.release_status, 30) === undefined) return null;
    if ((row.customer_id !== null && !uuid(row.customer_id)) || (row.release_id !== null && !uuid(row.release_id))) return null;
    seen.add(id);
    items.push(Object.freeze({ id, code, name, status }));
  }
  return Object.freeze({ items: Object.freeze(items), nextOffset, total });
}
