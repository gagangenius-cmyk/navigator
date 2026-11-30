import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, isAuthError } from '@/lib/apiAuth';
import { requireClientAuth, isClientAuthError } from '@/lib/clientApiAuth';
import { assertLeadAccess } from '@/lib/leadAccess';
import { findPrivateFile, readPrivateFile } from '@/lib/privateFiles';
import { logAudit } from '@/lib/auditLog';
import { captureError } from '@/lib/errorTracking';

const INLINE = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);

// The only way to open a stored client document: the client it belongs to, or a staff member
// who works with clients and has access to that lead. [name] is only there for a readable link.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const staff = requireAuth(request, ['operations.view', 'operations.manage', 'clients.view', 'leads.view']);
    const client = requireClientAuth(request);
    // Nobody signed in: answer before revealing whether the file exists.
    if (isAuthError(staff) && isClientAuthError(client)) return staff;

    const file = await findPrivateFile(id);
    const notFound = NextResponse.json({ error: 'File not found' }, { status: 404 });
    if (!file) return notFound;

    const isOwner = !isClientAuthError(client) && Number(client.leadId) === file.lead_id;
    const staffAllowed = !isAuthError(staff) && !(await assertLeadAccess(staff, file.lead_id));
    if (!isOwner && !staffAllowed) return notFound;

    const content = await readPrivateFile(id);
    await logAudit({
      entityType: 'private_file',
      entityId: id,
      action: 'download',
      summary: `${file.file_name} (lead #${file.lead_id}) opened by ${staffAllowed ? 'staff' : 'the client'}`,
      actorId: staffAllowed && !isAuthError(staff) ? Number(staff.id) : null,
    });

    return new NextResponse(new Uint8Array(content), {
      headers: {
        'Content-Type': file.mime_type,
        'Content-Length': String(content.length),
        'Content-Disposition': `${INLINE.has(file.mime_type) ? 'inline' : 'attachment'}; filename="${file.file_name}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    console.error('Failed to serve a private file:', error);
    captureError(error, { route: 'GET /api/files/[id]/[name]' });
    return NextResponse.json({ error: 'Failed to open the file' }, { status: 500 });
  }
}
