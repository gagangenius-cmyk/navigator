// Client documents are kept in the database and only served through GET /api/files/[id]/[name],
// which checks who is asking. (The Vercel Blob store is public: anyone with a link could open a file.)
import crypto from 'crypto';
import { QueryTypes } from 'sequelize';
import { sequelize } from '@/lib/sequelize';

// Vercel rejects larger request bodies before they reach the app.
export const MAX_PRIVATE_FILE_BYTES = 4.5 * 1024 * 1024;

const TYPES: Record<string, { extensions: string[]; magic: number[] }> = {
  'application/pdf': { extensions: ['pdf'], magic: [0x25, 0x50, 0x44, 0x46] },
  'image/jpeg': { extensions: ['jpg', 'jpeg'], magic: [0xff, 0xd8, 0xff] },
  'image/png': { extensions: ['png'], magic: [0x89, 0x50, 0x4e, 0x47] },
  'image/webp': { extensions: ['webp'], magic: [0x52, 0x49, 0x46, 0x46] },
  'application/msword': { extensions: ['doc'], magic: [0xd0, 0xcf, 0x11, 0xe0] },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { extensions: ['docx'], magic: [0x50, 0x4b] },
};

/**
 * The file type worked out from the name and the first bytes - the browser's declared type is not
 * trusted, because it decides how the file is served back. Returns null if it is not allowed.
 */
export function detectFileType(fileName: string, content: Buffer): string | null {
  const extension = fileName.toLowerCase().split('.').pop() || '';
  const match = Object.entries(TYPES).find(([, t]) => t.extensions.includes(extension));
  return match && match[1].magic.every((byte, i) => content[i] === byte) ? match[0] : null;
}

/** Why a file cannot be stored, or null when it can. */
export function privateFileError(fileName: string, content: Buffer): string | null {
  if (!content.length) return 'The file is empty';
  if (content.length > MAX_PRIVATE_FILE_BYTES) return 'The file is too large (maximum 4.5 MB)';
  return detectFileType(fileName, content) ? null : 'Use a PDF, JPG, PNG, WebP or Word file';
}

let ready: Promise<void> | null = null;
export const ensurePrivateFilesTable = async () => {
  if (!ready) {
    ready = sequelize.query(`
      CREATE TABLE IF NOT EXISTS crm_private_files (
        id CHAR(36) PRIMARY KEY,
        lead_id INT NOT NULL,
        file_name VARCHAR(255) NOT NULL,
        mime_type VARCHAR(150) NOT NULL,
        size_bytes INT NOT NULL,
        content LONGBLOB NOT NULL,
        uploaded_by_type ENUM('staff','client','link') NOT NULL,
        uploaded_by INT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_private_file_lead (lead_id)
      ) ENGINE=InnoDB
    `).then(() => undefined).catch((error) => {
      ready = null;
      throw error;
    });
  }
  await ready;
};

/** Store a checked file for a lead and return the link to save against the record. */
export async function savePrivateFile(input: {
  leadId: number;
  fileName: string;
  content: Buffer;
  uploadedByType: 'staff' | 'client' | 'link';
  uploadedBy?: number | null;
}): Promise<string> {
  const problem = privateFileError(input.fileName, input.content);
  if (problem) throw new Error(problem);
  await ensurePrivateFilesTable();
  const id = crypto.randomUUID();
  const safeName = input.fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-120);
  await sequelize.query(
    `INSERT INTO crm_private_files (id, lead_id, file_name, mime_type, size_bytes, content, uploaded_by_type, uploaded_by)
     VALUES (:id, :leadId, :fileName, :mime, :size, :content, :uploadedByType, :uploadedBy)`,
    {
      replacements: {
        id, leadId: input.leadId, fileName: safeName, mime: detectFileType(input.fileName, input.content), size: input.content.length,
        content: input.content, uploadedByType: input.uploadedByType, uploadedBy: input.uploadedBy ?? null,
      },
      logging: false, // never write file contents to the log
    },
  );
  return `/api/files/${id}/${safeName}`;
}

export async function findPrivateFile(id: string) {
  await ensurePrivateFilesTable();
  const [file] = await sequelize.query<{ lead_id: number; file_name: string; mime_type: string }>(
    'SELECT lead_id, file_name, mime_type FROM crm_private_files WHERE id = :id',
    { replacements: { id }, type: QueryTypes.SELECT },
  );
  return file || null;
}

export async function readPrivateFile(id: string): Promise<Buffer> {
  const [row] = await sequelize.query<{ content: Buffer }>(
    'SELECT content FROM crm_private_files WHERE id = :id',
    { replacements: { id }, type: QueryTypes.SELECT, logging: false },
  );
  return row.content;
}
