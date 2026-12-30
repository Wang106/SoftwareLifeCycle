/** Only the explicit project/customer pair can select a page of assignments. */
export const pageSize = 25;
const id = (v: unknown): v is string => typeof v === 'string' && v.length === 36 &&
  /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);

export function hardwarePath(project: string, customer: string, offset: number) {
  if (!id(project) || !id(customer) || !Number.isInteger(offset) ||
      offset < 0 || offset > 100000 || offset % pageSize !== 0) return null;
  return '/api/v1/selection-context/projects/' + project + '/bms-hardware?' +
    new URLSearchParams({ customer_id: customer, limit: String(pageSize), offset: String(offset) });
}

const keys = ['assignment_id','internal_project_id','internal_project_code','supplier_id',
  'supplier_code','supplier_name','model_id','model_code','hardware_id','hardware_code'] as const;
export type HardwareRow = Record<typeof keys[number], string>;
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function validRow(row: unknown): row is HardwareRow {
  if (!record(row) || Object.keys(row).length !== keys.length) return false;
  return keys.every(key => {
    const value = row[key];
    return key.endsWith('_id') ? id(value) :
      typeof value === 'string' && value.trim().length > 0 && value.length <= 400;
  });
}

export function parseHardware(value: unknown, project: string, customer: string) {
  if (!record(value) || Object.keys(value).length !== 4 ||
      value.project_id !== project || value.customer_id !== customer ||
      typeof value.has_more !== 'boolean' || !Array.isArray(value.items) ||
      value.items.length > pageSize || (value.has_more && value.items.length !== pageSize) ||
      !value.items.every(validRow)) return null;
  const items: HardwareRow[] = value.items;
  if (new Set(items.map(row => row.assignment_id)).size !== items.length) return null;
  return { items, hasMore: value.has_more };
}

export function groupHardware(rows: HardwareRow[]) {
  const groups = new Map<string, HardwareRow[]>();
  for (const row of rows) {
    const key = [row.internal_project_id, row.supplier_id, row.model_id].join('/');
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.values()];
}
