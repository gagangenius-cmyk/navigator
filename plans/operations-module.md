# Operations module

Source: three requirement PDFs from another CRM (Operations Module, Client Portal flow and Client Portal spec),
applied to Navigator.

## Phase 1 (built 2026-12-01)
- A case per client (same eligibility rule as the Client list), created and assigned automatically.
- List and Kanban, filters, KPI cards, bulk reassign. Case workspace: Overview, Documents, Payments (read only), Notes & Activity.
- Operations Setup: stages, checklist library, checklist and default owner per program, assignment rule, roles that handle cases.
- Documents are the client portal's `crm_client_documents`; the portal now builds its checklist from the library.
- Tables: `migrations/20261201_operations_module.sql`. Logic: `src/lib/opsCases.ts`.

## Not built yet
1. Reminders (single, bulk, automatic cadence) and email templates.
2. Downloads: ZIP with standard names, download log, private file storage.
3. Communication tab: email threads, compose, call and WhatsApp notes.
4. Submission, outcome, deadlines, calendar view, document tracker board.
5. Reports with CSV/PDF export.
6. Payment milestones tied to stages, payment reminders, hold rule.
7. Portal changes: login before payment with locked checklist, welcome email, activation link, versions.
8. Sales-to-Operations summary gate.

## Open questions (the specs come from another CRM, and disagree in places)
1. Reviewer sign-off before submission: the spec names a Canadian RCIC. Who, if anyone, signs off at Navigator?
2. Email: use the staff mailboxes already set up in Navigator (SMTP/IMAP), or Gmail sign-in (OAuth)?
3. Portal access: login before payment with a locked checklist (flow doc), or only after signed agreement,
   verified payment and a Sales summary (portal spec)?
4. Is that Sales-to-Operations summary wanted, and with which fields?
5. Payments: keep the existing instalment plans, or add stage-linked milestones?
6. Operations inbox address and WhatsApp (manual link first, or Business API)?
7. File storage for the remaining staff uploads (see below).

## File storage and portal passwords (done 2026-12-02)
- Client portal uploads, upload-link uploads and operations case uploads are stored in `crm_private_files` and served
  only by `/api/files/[id]/[name]` to the client concerned or staff with access to the lead (max 4.5 MB).
- Portal temporary passwords are shown once and emailed directly; only the hash is stored.
- Still to move: other staff uploads that use `uploadFileToBlob`, payment proofs, opportunity and HR documents.
