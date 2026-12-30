import { handleHardwareRegistration } from '../../../lib/browser-auth';

export const dynamic = 'force-dynamic';
export function POST(request: Request) {
  return handleHardwareRegistration(request, process.env);
}
