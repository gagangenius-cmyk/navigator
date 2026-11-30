// Document status of one case, computed from its checklist rows (crm_client_documents).

export type DocState = 'none' | 'not_started' | 'partial' | 'revision' | 'complete';

export interface DocRow {
  mandatory: number | boolean;
  status: string;
}

export interface DocSummary {
  state: DocState;
  /** Mandatory items uploaded or accepted. */
  received: number;
  accepted: number;
  /** Mandatory items on the checklist. */
  required: number;
  revision: number;
}

export const REVISION_STATUSES = ['Rejected', 'Resubmit Requested'];

export function summariseDocuments(rows: DocRow[]): DocSummary {
  const mandatory = rows.filter((r) => Boolean(Number(r.mandatory)));
  const received = mandatory.filter((r) => r.status === 'Submitted' || r.status === 'Approved').length;
  const accepted = mandatory.filter((r) => r.status === 'Approved').length;
  const revision = rows.filter((r) => REVISION_STATUSES.includes(r.status)).length;
  const required = mandatory.length;

  let state: DocState = 'partial';
  if (!rows.length) state = 'none';
  else if (revision) state = 'revision';
  else if (required && accepted === required) state = 'complete';
  else if (!rows.some((r) => r.status !== 'Pending')) state = 'not_started';

  return { state, received, accepted, required, revision };
}

export const DOC_STATE_LABELS: Record<DocState, string> = {
  none: 'No checklist',
  not_started: 'Not started',
  partial: 'Partial',
  revision: 'Revision required',
  complete: 'Complete',
};
