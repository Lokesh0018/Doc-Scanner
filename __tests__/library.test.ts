import {
  favoriteDocs,
  filterByTitle,
  libraryReducer,
  parseLibrary,
  serializeLibrary,
  sortedDocs,
  type LibraryDoc,
} from '../src/domain/library';

const doc = (id: string, over: Partial<LibraryDoc> = {}): LibraryDoc => ({
  id,
  title: `Doc ${id}`,
  kind: 'pdf',
  mimeType: 'application/pdf',
  sync: 'local',
  fileUri: `file:///data/folio/library/${id}.pdf`,
  pageCount: 2,
  byteSize: 1000,
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

describe('library', () => {
  it('adds newest first and ignores duplicate ids', () => {
    let s = libraryReducer({ docs: [] }, { type: 'library/add', doc: doc('a') });
    s = libraryReducer(s, { type: 'library/add', doc: doc('b') });
    s = libraryReducer(s, { type: 'library/add', doc: doc('a') });
    expect(s.docs.map(d => d.id)).toEqual(['b', 'a']);
  });

  it('renames and bumps updatedAt; removes', () => {
    let s = libraryReducer(
      { docs: [doc('a')] },
      { type: 'library/rename', id: 'a', title: 'Lease', now: 9 },
    );
    expect(s.docs[0]).toMatchObject({ title: 'Lease', updatedAt: 9 });
    s = libraryReducer(s, { type: 'library/remove', id: 'a' });
    expect(s.docs).toEqual([]);
  });

  it('sorts by most recently updated', () => {
    expect(
      sortedDocs([doc('a', { updatedAt: 1 }), doc('b', { updatedAt: 5 })]).map(d => d.id),
    ).toEqual(['b', 'a']);
  });

  it('filters by title only, case-insensitively', () => {
    const docs = [doc('a', { title: 'Lease Agreement' }), doc('b', { title: 'Invoice' })];
    expect(filterByTitle(docs, 'lease').map(d => d.id)).toEqual(['a']);
    expect(filterByTitle(docs, '  ')).toHaveLength(2);
  });

  it('round-trips through storage and rejects invalid entries', () => {
    const docs = [doc('a'), doc('b')];
    expect(parseLibrary(serializeLibrary(docs))).toEqual(docs);
    expect(parseLibrary('garbage')).toEqual([]);
    expect(parseLibrary(JSON.stringify({ docs: [doc('x', { fileUri: 'content://x' })] }))).toEqual(
      [],
    );
  });

  it('persists the optional favourite flag and stays compatible with older entries', () => {
    const docs = [doc('a', { favorite: true }), doc('b')];
    const back = parseLibrary(serializeLibrary(docs));
    expect(back[0]!.favorite).toBe(true);
    expect(back[1]).not.toHaveProperty('favorite');
    // v1 / early v2 entries have no field; junk values never star a document.
    const raw = JSON.stringify({ docs: [doc('c'), { ...doc('d'), favorite: 'yes' }] });
    expect(parseLibrary(raw).map(d => d.favorite)).toEqual([undefined, undefined]);
  });

  it('lists favourites newest first', () => {
    const docs = [
      doc('a', { favorite: true, updatedAt: 1 }),
      doc('b', { updatedAt: 9 }),
      doc('c', { favorite: true, updatedAt: 5 }),
    ];
    expect(favoriteDocs(docs).map(d => d.id)).toEqual(['c', 'a']);
  });
});
