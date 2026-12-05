import { apiGet } from '../../../lib/api';
import { parseProjectCatalog, parseProjectOptionsQuery } from '../../../lib/application-release-form-options';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const headers = { 'Cache-Control': 'no-store' };

function unavailable() {
  return Response.json({ error: 'project_catalog_unavailable' }, { status: 503, headers });
}

/** Public project catalog read used only to fill the application-release dropdown. */
export async function GET(request: Request) {
  const query = parseProjectOptionsQuery(new URL(request.url).searchParams);
  if (!query) return Response.json({ error: 'invalid_request' }, { status: 400, headers });
  const payload = await apiGet<unknown>(`/api/v1/organization-views/projects?limit=${query.limit}&offset=${query.offset}`);
  if (!parseProjectCatalog(payload, query)) return unavailable();
  return Response.json(payload, { headers });
}

export function POST() {
  return new Response(null, { status: 405, headers: { ...headers, Allow: 'GET' } });
}
