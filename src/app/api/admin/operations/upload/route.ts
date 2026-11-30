import { NextRequest, NextResponse } from 'next/server';
import { assertLeadAccess } from '@/lib/leadAccess';
import { privateFileError, savePrivateFile } from '@/lib/privateFiles';
import { apiError, invalidRequest } from '@/lib/apiError';
import { requireAuth, isAuthError } from '@/lib/apiAuth';

export const runtime = 'nodejs';


export async function POST(request: NextRequest) {
  try {
    const auth = requireAuth(request, ['operations.view', 'operations.manage']);
    if (isAuthError(auth)) return auth;

    const formData = await request.formData();
    const file = formData.get('file');
    const operationsModule = String(formData.get('module') || '').replace(/[^a-z0-9-]/gi, '');
    const leadId = String(formData.get('leadId') || '').replace(/\D/g, '');

    if (!(file instanceof File) || !operationsModule || !leadId) {
      return invalidRequest('A file, module, and leadId are required');
    }
    const accessError = await assertLeadAccess(auth, Number(leadId));
    if (accessError) return accessError;

    const content = Buffer.from(await file.arrayBuffer());
    const problem = privateFileError(file.name, content);
    if (problem) return NextResponse.json({ success: false, error: problem }, { status: 422 });
    const url = await savePrivateFile({ leadId: Number(leadId), fileName: file.name, content, uploadedByType: 'staff', uploadedBy: Number(auth.id) });

    return NextResponse.json({
      success: true,
      file: {
        name: file.name,
        size: file.size,
        type: file.type,
        url,
      },
    });
  } catch (error: unknown) {
    return apiError(error, 'Unable to upload file');
  }
}
