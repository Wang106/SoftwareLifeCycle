import { handleAssembly } from '../../../lib/browser-auth';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
/** GET exists only so the disabled answer is ours: 405 with private, no-store headers. */
export function GET(request: Request) { return handleAssembly(request, process.env); }
export function POST(request: Request) { return handleAssembly(request, process.env); }
