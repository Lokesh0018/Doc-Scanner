import { parseStoredSession } from '../src/domain/persistence';

const page = (over: Record<string, unknown> = {}) => ({
  id: 'p1',
  sourceUri: 'file:///data/user/0/com.folio.scanner/files/folio/originals/a.jpg',
  width: 1000,
  height: 1400,
  rotation: 0,
  filter: 'enhanced',
  status: 'imported',
  ...over,
});

const session = (pages: unknown[]) =>
  JSON.stringify({ id: 's', title: 'Scan', createdAt: 5, pages });

describe('parseStoredSession', () => {
  it('returns null for empty, corrupt or structurally invalid input', () => {
    expect(parseStoredSession('')).toBeNull();
    expect(parseStoredSession(null)).toBeNull();
    expect(parseStoredSession('{oops')).toBeNull();
    expect(parseStoredSession(JSON.stringify({ id: 1 }))).toBeNull();
  });

  it('restores valid pages in order', () => {
    const s = parseStoredSession(session([page(), page({ id: 'p2' })]));
    expect(s?.pages.map(p => p.id)).toEqual(['p1', 'p2']);
    expect(s?.createdAt).toBe(5);
  });

  it('drops pages that relied on expired picker grants (content://)', () => {
    const s = parseStoredSession(
      session([page({ sourceUri: 'content://media/picker/0/1' }), page({ id: 'p2' })]),
    );
    expect(s?.pages.map(p => p.id)).toEqual(['p2']);
  });

  it('drops pages with invalid fields and returns null when none remain', () => {
    expect(parseStoredSession(session([page({ rotation: 45 })]))).toBeNull();
    expect(parseStoredSession(session([page({ corners: { topLeft: { x: 1 } } })]))).toBeNull();
  });
});
