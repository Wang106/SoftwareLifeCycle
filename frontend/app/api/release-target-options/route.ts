import { apiGet } from '../../../lib/api';
import { parseReleaseCatalogPage, parseReleaseTargetQuery } from '../../../lib/release-target-selection';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const headers = { 'Cache-Control': 'no-store' };

function unavailable() {
  return Response.json({ error: 'release_catalog_unavailable' }, { status: 503, headers });
}

/** Public catalog read used only to fill a Freeze Snapshot release UUID. */
export async function GET(request: Request) {
  const query = parseReleaseTargetQuery(new URL(request.url).searchParams);
  if (!query) return Response.json({ error: 'invalid_request' }, { status: 400, headers });
  const payload = await apiGet<unknown>(`/api/v1/release-catalog/${query.kind}?limit=${query.limit}&offset=${query.offset}`);
  if (!parseReleaseCatalogPage(payload, query)) return unavailable();
  return Response.json(payload, { headers });
}

export function POST() {
  return new Response(null, { status: 405, headers: { ...headers, Allow: 'GET' } });
}
