import type { LibraryDoc } from '../src/domain/library';
import { filterByScope, parseLibrary, serializeLibrary } from '../src/domain/library';
import {
  backoffMs,
  detachFromCloud,
  enqueue,
  mergeRemote,
  normalizeServerUrl,
  parsePairingQr,
  uuidv7,
  type OutboxOp,
  type RemoteDoc,
} from '../src/domain/sync';

const local = (id: string, over: Partial<LibraryDoc> = {}): LibraryDoc => ({
  id,
  title: `Doc ${id}`,
  kind: 'pdf',
  mimeType: 'application/pdf',
  fileUri: `file:///lib/${id}.pdf`,
  pageCount: 2,
  byteSize: 100,
  createdAt: 1,
  updatedAt: 1,
  sync: 'synced',
  remoteId: `r-${id}`,
  remoteRevision: 2,
  sha256: 'aaa',
  ...over,
});

const remote = (id: string, over: Partial<RemoteDoc> = {}): RemoteDoc => ({
  id,
  title: `Doc`,
  kind: 'pdf',
  revision: 3,
  pageCount: 2,
  deletedAt: null,
  createdAt: '2026-12-12T10:00:00Z',
  updatedAt: '2026-12-12T10:00:00Z',
  current: {
    id: 'v1',
    mimeType: 'application/pdf',
    byteSize: 100,
    sha256: 'aaa',
    hasThumbnail: true,
  },
  ...over,
});

describe('mergeRemote', () => {
  it('adds documents from other devices as cloud-only', () => {
    const r = mergeRemote(
      [],
      [
        remote('L1', {
          title: 'Laptop upload',
          kind: 'image',
          current: { id: 'v', mimeType: 'image/png', byteSize: 9, sha256: 'x', hasThumbnail: true },
        }),
      ],
      new Set(),
    );
    expect(r.docs).toHaveLength(1);
    expect(r.docs[0]).toMatchObject({
      id: 'L1',
      remoteId: 'L1',
      sync: 'cloud',
      kind: 'image',
      sha256: 'x',
    });
    expect(r.docs[0]!.fileUri).toBeUndefined();
  });

  it('ignores documents still uploading elsewhere', () => {
    expect(mergeRemote([], [remote('L1', { current: null })], new Set()).docs).toEqual([]);
  });

  it('applies remote renames and revisions to synced docs', () => {
    const r = mergeRemote(
      [local('a')],
      [remote('r-a', { title: 'Renamed on laptop', revision: 5 })],
      new Set(),
    );
    expect(r.docs[0]).toMatchObject({
      title: 'Renamed on laptop',
      remoteRevision: 5,
      sync: 'synced',
    });
  });

  it('never overwrites a local edit that is still pending', () => {
    const mine = local('a', { title: 'My new name', sync: 'pending' });
    const r = mergeRemote(
      [mine],
      [remote('r-a', { title: 'Their name', revision: 9 })],
      new Set(['a']),
    );
    expect(r.docs[0]!.title).toBe('My new name');
  });

  it('marks the local copy outdated when content changed elsewhere', () => {
    const r = mergeRemote(
      [local('a')],
      [
        remote('r-a', {
          current: {
            id: 'v2',
            mimeType: 'application/pdf',
            byteSize: 200,
            sha256: 'bbb',
            hasThumbnail: false,
          },
        }),
      ],
      new Set(),
    );
    expect(r.docs[0]).toMatchObject({
      sync: 'cloud',
      fileUri: undefined,
      sha256: 'bbb',
      byteSize: 200,
    });
    expect(r.effects).toContainEqual({ kind: 'deleteLocalFile', uri: 'file:///lib/a.pdf' });
  });

  it('propagates deletions of synced docs (removes copy) but keeps edited copies', () => {
    const del = remote('r-a', { deletedAt: '2026-12-12T11:00:00Z' });
    const synced = mergeRemote([local('a')], [del], new Set());
    expect(synced.docs).toEqual([]);
    expect(synced.effects).toContainEqual({ kind: 'deleteLocalFile', uri: 'file:///lib/a.pdf' });

    const edited = mergeRemote([local('a', { sync: 'error' })], [del], new Set());
    expect(edited.docs).toHaveLength(1);
    expect(edited.docs[0]).toMatchObject({ sync: 'local', remoteId: undefined });
    expect(edited.effects.some(e => e.kind === 'notice')).toBe(true);
  });

  it('never deletes a local file whose upload is pending', () => {
    const r = mergeRemote(
      [local('a', { sync: 'pending' })],
      [remote('r-a', { deletedAt: 'x' })],
      new Set(['a']),
    );
    expect(r.docs).toHaveLength(1);
    expect(r.effects).toEqual([]);
  });
});

describe('outbox', () => {
  const up = (docId: string): OutboxOp => ({
    opId: `u-${docId}`,
    type: 'upload',
    docId,
    attempts: 0,
  });
  it('collapses redundant operations', () => {
    let o = enqueue([], up('a'));
    o = enqueue(o, up('a'));
    expect(o).toHaveLength(1);
    o = enqueue(o, { opId: 'r1', type: 'rename', docId: 'a', title: 'x', attempts: 0 }); // upload carries title
    expect(o).toHaveLength(1);
    o = enqueue(o, {
      opId: 'd',
      type: 'delete',
      docId: 'a',
      remoteId: 'r',
      revision: 1,
      attempts: 0,
    });
    expect(o.map(x => x.type)).toEqual(['delete']);
  });
  it('keeps only the latest rename', () => {
    let o = enqueue([], { opId: 'r1', type: 'rename', docId: 'b', title: 'one', attempts: 0 });
    o = enqueue(o, { opId: 'r2', type: 'rename', docId: 'b', title: 'two', attempts: 0 });
    expect(o).toEqual([{ opId: 'r2', type: 'rename', docId: 'b', title: 'two', attempts: 0 }]);
  });
  it('backs off exponentially with a cap', () => {
    expect(backoffMs(1)).toBe(2000);
    expect(backoffMs(3)).toBe(8000);
    expect(backoffMs(50)).toBe(300000);
  });
});

describe('pairing & server address', () => {
  it('parses the QR payload from the web app', () => {
    const q = parsePairingQr(
      'shmdoc://pair?u=https%3A%2F%2Fdocs.shmtech.in&s=01a26993-270a-702d-9f38-4680b14b04f7&k=abc_DEF-123',
    );
    expect(q).toEqual({
      serverUrl: 'https://docs.shmtech.in',
      sessionId: '01a26993-270a-702d-9f38-4680b14b04f7',
      secret: 'abc_DEF-123',
    });
  });
  it('rejects foreign or insecure QR codes', () => {
    expect(parsePairingQr('https://evil.example')).toBeNull();
    expect(
      parsePairingQr(
        'shmdoc://pair?u=http%3A%2F%2Fdocs.x&s=01a26993-270a-702d-9f38-4680b14b04f7&k=a',
      ),
    ).toBeNull();
  });
  it('normalises typed server addresses and enforces HTTPS', () => {
    expect(normalizeServerUrl('docs.shmtech.in/')).toBe('https://docs.shmtech.in');
    expect(normalizeServerUrl('http://docs.shmtech.in')).toBeNull();
    expect(normalizeServerUrl('http://10.0.2.2:8080')).toBe('http://10.0.2.2:8080');
    expect(normalizeServerUrl('')).toBeNull();
  });
  it('generates UUIDv7 ids the server accepts', () => {
    expect(uuidv7()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });
});

describe('library v2 persistence', () => {
  it('upgrades v1 entries to local-only PDFs', () => {
    const v1 = JSON.stringify({
      version: 1,
      docs: [
        {
          id: 'x',
          title: 'Old',
          fileUri: 'file:///lib/x.pdf',
          pageCount: 1,
          byteSize: 5,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    });
    expect(parseLibrary(v1)[0]).toMatchObject({
      kind: 'pdf',
      mimeType: 'application/pdf',
      sync: 'local',
    });
  });
  it('round-trips cloud-only documents and filters by scope', () => {
    const docs = [
      local('a'),
      local('c', { fileUri: undefined, sync: 'cloud' }),
      local('p', { remoteId: undefined, sync: 'local' }),
    ];
    const back = parseLibrary(serializeLibrary(docs));
    expect(back).toHaveLength(3);
    expect(filterByScope(back, 'phone').map(d => d.id)).toEqual(['a', 'p']);
    expect(filterByScope(back, 'cloud').map(d => d.id)).toEqual(['a', 'c']);
  });
});

describe('detachFromCloud', () => {
  it('keeps every local file as a local-only document and strips cloud metadata', () => {
    const docs: LibraryDoc[] = [
      local('a', { remoteVersionId: 'v1' }),
      local('b', { sync: 'error', syncError: 'Upload failed' }),
      local('c', { sync: 'local', remoteId: undefined, remoteRevision: undefined }),
      local('d', { sync: 'pending' }),
    ];
    const out = detachFromCloud(docs);
    expect(out.map(d => d.id)).toEqual(['a', 'b', 'c', 'd']);
    for (const d of out) {
      expect(d.sync).toBe('local');
      expect(d.remoteId).toBeUndefined();
      expect(d.remoteRevision).toBeUndefined();
      expect(d.remoteVersionId).toBeUndefined();
      expect(d.syncError).toBeUndefined();
      expect(d.fileUri).toBe(`file:///lib/${d.id}.pdf`);
    }
    // Content facts survive (the sha is recomputed on the next upload of a local doc).
    expect(out[0]!.title).toBe('Doc a');
    expect(out[0]!.byteSize).toBe(100);
  });

  it('drops cloud-only entries that have no local file', () => {
    const out = detachFromCloud([
      local('a'),
      local('cloudOnly', { fileUri: undefined, sync: 'cloud' }),
    ]);
    expect(out.map(d => d.id)).toEqual(['a']);
  });

  it('does not mutate its input and handles an empty library', () => {
    const docs = [local('a')];
    detachFromCloud(docs);
    expect(docs[0]!.remoteId).toBe('r-a');
    expect(docs[0]!.sync).toBe('synced');
    expect(detachFromCloud([])).toEqual([]);
  });

  it('makes detached documents count as only-on-this-phone (eligible for Upload all)', () => {
    const out = detachFromCloud([local('a'), local('b', { sync: 'local', remoteId: undefined })]);
    expect(out.filter(d => d.fileUri && !d.remoteId && d.sync === 'local')).toHaveLength(2);
  });
});
