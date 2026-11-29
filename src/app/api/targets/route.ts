import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, isAuthError } from '@/lib/apiAuth';
import { createTarget, listTargetsWithProgress, listPeople, TargetError } from '@/lib/salesTargets';
import { assignableOwners, type TargetScope } from '@/lib/targetPolicy';
import { readTargetInput } from '@/lib/targetDates';

// No permission key here on purpose: who may see or set what depends on the
// reporting line (src/lib/targetPolicy.ts), and every signed-in user may see their own.
export async function GET(request: NextRequest) {
  const auth = requireAuth(request);
  if (isAuthError(auth)) return auth;
  try {
    const includeCancelled = new URL(request.url).searchParams.get('includeCancelled') === '1';
    const { targets, people } = await listTargetsWithProgress(auth, { includeCancelled });
    const options = (scope: TargetScope) => assignableOwners(auth, people, scope)
      .map(({ id, name, roleName }) => ({ id, name, roleName }));
    return NextResponse.json({ targets, assignable: { team: options('team'), individual: options('individual') } });
  } catch (error) {
    console.error('Error fetching targets:', error);
    return NextResponse.json({ error: 'Failed to fetch targets' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const auth = requireAuth(request);
  if (isAuthError(auth)) return auth;
  try {
    const body = await request.json().catch(() => ({}));
    const scope = body.scope as TargetScope;
    if (scope !== 'team' && scope !== 'individual') {
      return NextResponse.json({ error: 'Choose a team target or a counselor target' }, { status: 400 });
    }
    const checked = await readTargetInput(body);
    if ('error' in checked) return NextResponse.json({ error: checked.error }, { status: 400 });

    const ownerId = Number(body.ownerId);
    if (!assignableOwners(auth, await listPeople(), scope).some((p) => p.id === ownerId)) {
      return NextResponse.json({ error: 'You cannot set this target for that person' }, { status: 403 });
    }
    const target = await createTarget(auth.id, scope, ownerId, checked.values);
    return NextResponse.json({ target }, { status: 201 });
  } catch (error) {
    if (error instanceof TargetError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Error saving target:', error);
    return NextResponse.json({ error: 'Failed to save target' }, { status: 500 });
  }
}
