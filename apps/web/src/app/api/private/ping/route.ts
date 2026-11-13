import { NextResponse } from 'next/server';
import { getOperatorSession } from '@/lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const session = await getOperatorSession(request.headers);
  const headers = { 'Cache-Control': 'private, no-store' };
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
  return NextResponse.json({ status: 'ok' }, { headers });
}
