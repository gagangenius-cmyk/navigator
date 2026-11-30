import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, isAuthError } from '@/lib/apiAuth';
import { recordHeartbeat, requestMeta, sessionIdOf } from '@/lib/userActivity';
import { captureError } from '@/lib/errorTracking';

// A signed-in user's own heartbeat. Ended and blocked sessions never get here (src/proxy.ts).
export async function POST(request: NextRequest) {
  const auth = requireAuth(request);
  if (isAuthError(auth)) return auth;
  try {
    const body = await request.json().catch(() => ({}));
    const result = await recordHeartbeat({
      employeeId: Number(auth.id),
      sessionId: sessionIdOf(auth),
      active: body.active === true,
      pageOpened: body.pageOpened === true,
      path: typeof body.path === 'string' && body.path.startsWith('/') ? body.path : null,
      meta: requestMeta(request.headers),
    });
    return NextResponse.json(result);
  } catch (error) {
    console.error('Heartbeat failed:', error);
    captureError(error, { route: 'POST /api/activity/heartbeat' });
    return NextResponse.json({ error: 'Heartbeat failed' }, { status: 500 });
  }
}
