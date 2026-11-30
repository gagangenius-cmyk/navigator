import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/sequelize', () => ({ sequelize: {} }));

import { MAX_PRIVATE_FILE_BYTES, detectFileType, privateFileError } from '@/lib/privateFiles';

const pdf = Buffer.from('%PDF-1.4 test');

describe('private file checks', () => {
  it('accepts a file whose content matches its name', () => {
    expect(detectFileType('Passport.PDF', pdf)).toBe('application/pdf');
    expect(privateFileError('photo.jpg', Buffer.from([0xff, 0xd8, 0xff, 0x00]))).toBeNull();
  });

  it('refuses pages, scripts and renamed files', () => {
    expect(privateFileError('page.html', Buffer.from('<html>'))).toMatch(/PDF/);
    expect(privateFileError('fake.pdf', Buffer.from('<script>'))).toMatch(/PDF/);
    expect(privateFileError('logo.svg', Buffer.from('<svg>'))).toMatch(/PDF/);
  });

  it('refuses empty and oversized files', () => {
    expect(privateFileError('a.pdf', Buffer.alloc(0))).toMatch(/empty/);
    expect(privateFileError('a.pdf', Buffer.concat([pdf, Buffer.alloc(MAX_PRIVATE_FILE_BYTES)]))).toMatch(/too large/);
  });
});
