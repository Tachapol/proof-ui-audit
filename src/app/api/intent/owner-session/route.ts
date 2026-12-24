import { respond } from '@/lib/project/backend/http';
import { getOwnerSessionStatus, signInOwner, signOutOwner } from '@/lib/project/intent/owner-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return respond(async () => getOwnerSessionStatus(request));
}

export function POST(request: Request) {
  return respond(() => signInOwner(request));
}

export function DELETE(request: Request) {
  return respond(async () => signOutOwner(request));
}
