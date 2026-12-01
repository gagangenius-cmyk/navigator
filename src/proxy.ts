import { NextRequest, NextResponse } from 'next/server';
import { jwtVerify } from 'jose';
import { getJwtSecret } from '@/lib/jwtSecret';
import { checkSession, logEvent, requestMeta, type SessionVerdict } from '@/lib/userActivity';
import { isExportRequest } from '@/lib/exportPolicy';
import { canExportData } from '@/lib/roleChecks';

// Runs on the Node.js runtime (the Next 16 default for proxy), in front of /admin pages and the API.
//  - /admin: no valid staff session, no page. Every page and API route still checks for itself.
//  - Both: a session that was logged out or force-ended, or belongs to a blocked or deactivated
//    user, is refused here. The token itself is stateless, so this is what makes ending it work.
// It never adds a sign-in requirement to an API route: requests without a staff token (webhooks,
// cron, client portal, public forms) pass straight through to the route's own checks.
const encodedSecret = new TextEncoder().encode(getJwtSecret());

// Signing in or out must work with a dead cookie still in the browser; the client portal has its own.
const UNCHECKED = [/^\/api\/auth\/(login|logout|verify-mfa)$/, /^\/api\/mobile\/auth\//, /^\/api\/clientportal/, /^\/api\/client-portal/];

type StaffToken = { id: number; sid?: string; iat?: number; roleName?: string; type?: string };

async function staffToken(request: NextRequest): Promise<StaffToken | null> {
  // Same order as requireAuth(): cookie first, then Bearer.
  const token = request.cookies.get('auth-token')?.value
    || request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, encodedSecret, { algorithms: ['HS256'] });
    // Client-portal and half-finished MFA tokens are not staff sessions.
    if (payload.principalType === 'client' || payload.purpose || !payload.id) return null;
    return payload as unknown as StaffToken;
  } catch {
    return null;
  }
}

// A short cache keeps this to one query per session every few seconds, so ending a session
// takes effect within CACHE_MS.
const CACHE_MS = 10_000;
const cache = new Map<string, { verdict: SessionVerdict; until: number }>();

async function verdictFor(token: StaffToken): Promise<SessionVerdict> {
  const key = `${token.id}:${token.sid || token.iat}`;
  const cached = cache.get(key);
  if (cached && cached.until > Date.now()) return cached.verdict;
  try {
    const verdict = await checkSession(token);
    if (cache.size > 2000) cache.clear();
    cache.set(key, { verdict, until: Date.now() + CACHE_MS });
    return verdict;
  } catch (error) {
    // A database hiccup (or tables not created yet) must not sign the whole company out.
    console.error('Session check failed:', error instanceof Error ? error.message : error);
    return cached?.verdict ?? 'ok';
  }
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isPage = pathname.startsWith('/admin');
  if (!isPage && UNCHECKED.some((pattern) => pattern.test(pathname))) return NextResponse.next();

  const token = await staffToken(request);
  if (!token) {
    return isPage ? NextResponse.redirect(new URL('/login', request.url)) : NextResponse.next();
  }

  const verdict = await verdictFor(token);
  if (verdict === 'ok') {
    if (isPage || !isExportRequest(request.method, pathname, request.nextUrl.searchParams)) return NextResponse.next();
    const allowed = canExportData(token);
    // The CEO sees every export, and every refused attempt, under User Activity. Logging never blocks the request.
    await logEvent({
      employeeId: Number(token.id),
      event: allowed ? 'export' : 'export_blocked',
      detail: `${pathname}${request.nextUrl.search}`,
      ip: requestMeta(request.headers).ip,
    }).catch((error) => console.error('Failed to record an export:', error instanceof Error ? error.message : error));
    return allowed
      ? NextResponse.next()
      : NextResponse.json({ error: 'You do not have permission to export data' }, { status: 403 });
  }

  const response = isPage
    ? NextResponse.redirect(new URL('/login', request.url))
    : NextResponse.json(
      { error: verdict === 'blocked' ? 'Your access has been blocked.' : 'Your session has ended. Please sign in again.', code: 'session_ended' },
      { status: 401 },
    );
  response.cookies.set('auth-token', '', { httpOnly: true, maxAge: 0 });
  return response;
}

export const config = {
  matcher: ['/admin/:path*', '/api/:path*'],
};
