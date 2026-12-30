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

export type Candidate = Omit<HardwareRow, 'assignment_id'>;
type Scope = {project_id:string; customer_id:string};
type Register = Scope & Pick<Candidate, 'internal_project_id'|'supplier_id'|'model_id'|'hardware_id'> &
  {request_id:string; reason:string};

export function registrationInput(v: unknown): Register | (Scope & {offset:number}) | null {
  if (!record(v) || !id(v.project_id) || !id(v.customer_id)) return null;
  const scope = {project_id:v.project_id, customer_id:v.customer_id};
  if (Object.keys(v).length === 3 && typeof v.offset === 'number' &&
      hardwarePath(scope.project_id,scope.customer_id,v.offset)) return {...scope,offset:v.offset};
  if (Object.keys(v).length !== 8 || !id(v.internal_project_id) || !id(v.supplier_id) ||
      !id(v.model_id) || !id(v.hardware_id) || !id(v.request_id) ||
      typeof v.reason !== 'string' || !v.reason.trim() || v.reason.length > 500) return null;
  return {...scope, internal_project_id:v.internal_project_id,supplier_id:v.supplier_id,
    model_id:v.model_id,hardware_id:v.hardware_id,request_id:v.request_id,reason:v.reason.trim()};
}

export function registrationResult(v: unknown, input: NonNullable<ReturnType<typeof registrationInput>>) {
  if (!record(v)) return null;
  if ('request_id' in input) {
    if (v.request_id !== input.request_id || !id(v.assignment_id) ||
        v.audit_event_no !== 'BMS-HW-'+input.request_id.replaceAll('-','')) return null;
    return {assignment_id:v.assignment_id, audit_event_no:v.audit_event_no};
  }
  if (v.project_id !== input.project_id || v.customer_id !== input.customer_id ||
      typeof v.has_more !== 'boolean' || !Array.isArray(v.items) || v.items.length > pageSize ||
      (v.has_more && v.items.length !== pageSize)) return null;
  const items: Candidate[] = [];
  for (const row of v.items) {
    if (!record(row) || 'assignment_id' in row || !validRow({...row,assignment_id:input.project_id})) return null;
    items.push(row as Candidate);
  }
  return {items,has_more:v.has_more};
}
