import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, isAuthError } from '@/lib/apiAuth';
import { cancelTarget, getTarget, listPeople, targetHistory, updateTarget, TargetError } from '@/lib/salesTargets';
import { canModifyTarget, visibleOwnerIds } from '@/lib/targetPolicy';
import { readTargetInput } from '@/lib/targetDates';

type Context = { params: Promise<{ id: string }> };

const fail = (error: unknown, message: string) => {
  if (error instanceof TargetError) return NextResponse.json({ error: error.message }, { status: error.status });
  console.error(message, error);
  return NextResponse.json({ error: message }, { status: 500 });
};

/** History of one target, for anyone who can see it. */
export async function GET(request: NextRequest, { params }: Context) {
  const auth = requireAuth(request);
  if (isAuthError(auth)) return auth;
  try {
    const target = await getTarget(Number((await params).id) || 0);
    const visible = visibleOwnerIds(auth, await listPeople());
    if (visible && !visible.includes(target.ownerId)) return NextResponse.json({ error: 'Target not found' }, { status: 404 });
    return NextResponse.json({ history: await targetHistory(target.id) });
  } catch (error) {
    return fail(error, 'Failed to load target history');
  }
}

export async function PATCH(request: NextRequest, { params }: Context) {
  const auth = requireAuth(request);
  if (isAuthError(auth)) return auth;
  try {
    const target = await getTarget(Number((await params).id) || 0);
    if (!canModifyTarget(auth, await listPeople(), target)) {
      return NextResponse.json({ error: 'You cannot change this target' }, { status: 403 });
    }
    if (target.status !== 'active') return NextResponse.json({ error: 'A cancelled target cannot be changed' }, { status: 409 });
    const checked = await readTargetInput(await request.json().catch(() => ({})));
    if ('error' in checked) return NextResponse.json({ error: checked.error }, { status: 400 });
    return NextResponse.json({ target: await updateTarget(auth.id, target, checked.values) });
  } catch (error) {
    return fail(error, 'Failed to update target');
  }
}

/** Cancels the target. Rows are kept for the audit trail. */
export async function DELETE(request: NextRequest, { params }: Context) {
  const auth = requireAuth(request);
  if (isAuthError(auth)) return auth;
  try {
    const target = await getTarget(Number((await params).id) || 0);
    if (!canModifyTarget(auth, await listPeople(), target)) {
      return NextResponse.json({ error: 'You cannot cancel this target' }, { status: 403 });
    }
    if (target.status !== 'active') return NextResponse.json({ error: 'This target is already cancelled' }, { status: 409 });
    await cancelTarget(auth.id, target);
    return NextResponse.json({ success: true });
  } catch (error) {
    return fail(error, 'Failed to cancel target');
  }
}
