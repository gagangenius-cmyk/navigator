import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, isAuthError } from '@/lib/apiAuth';
import { isCeo } from '@/lib/roleChecks';
import { dubaiToday } from '@/lib/dubaiDate';
import { loadPeriodConfig } from '@/lib/salesPeriods';
import { getPeriod, keyForDate, periodStart, shiftKey, startDayFor } from '@/lib/salesPeriodPolicy';
import { changeSalesPeriod, TargetError } from '@/lib/salesTargets';

/** Sales periods around today. Every signed-in user needs them to read reports. */
export async function GET(request: NextRequest) {
  const auth = requireAuth(request);
  if (isAuthError(auth)) return auth;
  try {
    const config = await loadPeriodConfig();
    const today = dubaiToday();
    const currentKey = keyForDate(config, today);
    const periods = Array.from({ length: 37 }, (_, i) => {
      const key = shiftKey(currentKey, i - 24);
      // The end can still be moved while the following period has not started.
      return { ...getPeriod(config, key), editable: periodStart(config, shiftKey(key, 1)) > today };
    });
    return NextResponse.json({
      today,
      currentKey,
      startDay: startDayFor(config, shiftKey(currentKey, 24)),
      periods,
      canEdit: isCeo(auth),
    });
  } catch (error) {
    console.error('Error loading sales periods:', error);
    return NextResponse.json({ error: 'Failed to load sales periods' }, { status: 500 });
  }
}

/** CEO only: { startDay } or { key, endDate }. */
export async function PUT(request: NextRequest) {
  const auth = requireAuth(request);
  if (isAuthError(auth)) return auth;
  if (!isCeo(auth)) return NextResponse.json({ error: 'Only the CEO can change sales periods' }, { status: 403 });
  try {
    const body = await request.json().catch(() => ({}));
    const change = body.startDay !== undefined
      ? { startDay: Number(body.startDay) }
      : { key: String(body.key || ''), endDate: String(body.endDate || '') };
    return NextResponse.json({ success: true, ...(await changeSalesPeriod(auth.id, change)) });
  } catch (error) {
    if (error instanceof TargetError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Error changing sales period:', error);
    return NextResponse.json({ error: 'Failed to change the sales period' }, { status: 500 });
  }
}
