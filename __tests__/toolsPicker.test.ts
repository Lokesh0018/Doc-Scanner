import type { LibraryDoc } from '../src/domain/library';
import { pickerDocs, singleDocToolRoute } from '../src/domain/pdfTools';

const doc = (p: Partial<LibraryDoc> = {}): LibraryDoc => ({
  id: 'd1',
  title: 'Lease',
  kind: 'pdf',
  mimeType: 'application/pdf',
  fileUri: 'file:///lib/a.pdf',
  pageCount: 4,
  byteSize: 1000,
  createdAt: 1,
  updatedAt: 1,
  sync: 'synced',
  ...p,
});

describe('document picker', () => {
  const docs = [
    doc({ id: 'old', title: 'Old invoice', updatedAt: 1 }),
    doc({ id: 'new', title: 'New contract', updatedAt: 5 }),
    doc({ id: 'fav', title: 'Passport', updatedAt: 2, favorite: true }),
    doc({ id: 'cloud', title: 'Cloud invoice', updatedAt: 3, fileUri: undefined, sync: 'cloud' }),
    doc({ id: 'img', title: 'Photo', kind: 'image', mimeType: 'image/jpeg', updatedAt: 9 }),
    doc({ id: 'empty', title: 'Empty', pageCount: 0, updatedAt: 8 }),
  ];

  it('lists usable and cloud-only PDFs, favourites first, then most recent', () => {
    expect(pickerDocs(docs, '').map(d => d.id)).toEqual(['fav', 'new', 'cloud', 'old']);
  });

  it('filters by title, case-insensitively, ignoring surrounding spaces', () => {
    expect(pickerDocs(docs, '  INVOICE ').map(d => d.id)).toEqual(['cloud', 'old']);
    expect(pickerDocs(docs, 'nothing')).toEqual([]);
  });

  it('does not mutate the library order', () => {
    const copy = docs.map(d => d.id);
    pickerDocs(docs, '');
    expect(docs.map(d => d.id)).toEqual(copy);
  });

  it('maps each tool to its screen', () => {
    expect(singleDocToolRoute('extract', 'a')).toEqual({
      name: 'PdfPages',
      params: { id: 'a', mode: 'extract' },
    });
    expect(singleDocToolRoute('edit', 'a')).toEqual({
      name: 'PdfPages',
      params: { id: 'a', mode: 'edit' },
    });
    expect(singleDocToolRoute('compress', 'a')).toEqual({
      name: 'PdfCompress',
      params: { id: 'a' },
    });
    expect(singleDocToolRoute('sign', 'a')).toEqual({ name: 'PdfSign', params: { id: 'a' } });
    expect(singleDocToolRoute('view', 'a')).toEqual({ name: 'PdfViewer', params: { id: 'a' } });
  });
});
