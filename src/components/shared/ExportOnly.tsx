'use client';

import type { ReactNode } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { canExportData } from '@/lib/roleChecks';

/** Shows an export / download control only to people allowed to take data out of the CRM. */
export default function ExportOnly({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  return canExportData(user as never) ? <>{children}</> : null;
}
