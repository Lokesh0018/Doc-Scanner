import { describe, expect, it } from 'vitest';
import { formatBytes, pages, typeLabel } from '../src/lib/format';
import { MAX_BYTES, mimeOf, rejectReason, titleFromName } from '../src/lib/upload';
import { uuidv7 } from '../src/lib/uuid';

describe('upload validation', () => {
  it('accepts supported types, including when the browser reports no MIME type', () => {
    expect(rejectReason('scan.pdf', 'application/pdf', 1000)).toBeNull();
    expect(rejectReason('photo.JPG', '', 1000)).toBeNull();
    expect(mimeOf('photo.JPG', '')).toBe('image/jpeg');
    expect(mimeOf('x.webp', 'image/webp')).toBe('image/webp');
  });
  it('rejects HEIC with guidance, unsupported types, empty and oversized files', () => {
    expect(rejectReason('IMG_1.HEIC', 'image/heic', 1000)).toMatch(/HEIC/);
    expect(rejectReason('notes.docx', 'application/vnd.openxmlformats', 1000)).toMatch(/Only PDF/);
    expect(rejectReason('a.pdf', 'application/pdf', 0)).toMatch(/empty/);
    expect(rejectReason('a.pdf', 'application/pdf', MAX_BYTES + 1)).toMatch(/50 MB/);
  });
  it('derives a clean title from the file name', () => {
    expect(titleFromName('Lease agreement.final.pdf')).toBe('Lease agreement.final');
    expect(titleFromName('.pdf')).toBe('Untitled');
  });
});

describe('format & ids', () => {
  it('formats sizes and labels', () => {
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(3 * 1024 ** 3)).toBe('3.0 GB');
    expect(pages(1)).toBe('1 page');
    expect(pages(null)).toBeNull();
    expect(typeLabel('image/jpeg')).toBe('JPG');
    expect(typeLabel('application/pdf')).toBe('PDF');
  });
  it('generates valid, time-ordered UUIDv7', () => {
    const a = uuidv7(1000);
    const b = uuidv7(2000);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a < b).toBe(true);
  });
});
