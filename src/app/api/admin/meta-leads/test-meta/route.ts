import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, isAuthError } from '@/lib/apiAuth';
import { testMetaConnection } from '@/lib/meta/graph-api';

export async function POST(request: NextRequest) {
  const cu = requireAuth(request, ['admin.access']);
  if (isAuthError(cu)) return cu;

  const result = await testMetaConnection();
  return NextResponse.json(result);
}
