import {
  defaultDocumentTitle,
  initialSessionState,
  nextRotation,
  outputKey,
  sessionReducer,
  validateFileName,
  type SessionState,
} from '../src/domain/session';
import type { ScanPage } from '../src/domain/types';

const page = (id: string): ScanPage => ({
  id,
  sourceUri: `content://media/picker/${id}`,
  width: 1000,
  height: 1400,
  rotation: 0,
  filter: 'original',
  status: 'imported',
});

const started = (): SessionState =>
  sessionReducer(initialSessionState, { type: 'session/start', id: 's1', title: 'Scan', now: 1 });

const withPages = (...ids: string[]) =>
  sessionReducer(started(), { type: 'pages/add', pages: ids.map(page) });

const order = (s: SessionState) => s.session!.pages.map(p => p.id);

describe('sessionReducer', () => {
  it('ignores page actions when no session exists', () => {
    const s = sessionReducer(initialSessionState, { type: 'pages/add', pages: [page('a')] });
    expect(s.session).toBeNull();
  });

  it('adds pages in order and rejects duplicate ids', () => {
    let s = withPages('a', 'b');
    s = sessionReducer(s, { type: 'pages/add', pages: [page('b'), page('c')] });
    expect(order(s)).toEqual(['a', 'b', 'c']);
  });

  it('moves pages and keeps export order consistent', () => {
    const s = sessionReducer(withPages('a', 'b', 'c', 'd'), { type: 'pages/move', from: 0, to: 2 });
    expect(order(s)).toEqual(['b', 'c', 'a', 'd']);
  });

  it('treats out-of-range moves as no-ops', () => {
    const s0 = withPages('a', 'b');
    expect(sessionReducer(s0, { type: 'pages/move', from: 1, to: 2 })).toBe(s0);
    expect(sessionReducer(s0, { type: 'pages/move', from: -1, to: 0 })).toBe(s0);
  });

  it('removes and restores a page at its original position (undo)', () => {
    const s0 = withPages('a', 'b', 'c');
    const removed = sessionReducer(s0, { type: 'pages/remove', pageId: 'b' });
    expect(order(removed)).toEqual(['a', 'c']);
    const restored = sessionReducer(removed, {
      type: 'pages/restore',
      page: s0.session!.pages[1],
      index: 1,
    });
    expect(order(restored)).toEqual(['a', 'b', 'c']);
    // Restoring twice must not create a duplicate reference.
    expect(
      sessionReducer(restored, { type: 'pages/restore', page: s0.session!.pages[1], index: 0 }),
    ).toBe(restored);
  });

  it('duplicates a page right after the original with a new id', () => {
    const s = sessionReducer(withPages('a', 'b'), {
      type: 'pages/duplicate',
      pageId: 'a',
      newId: 'a2',
    });
    expect(order(s)).toEqual(['a', 'a2', 'b']);
    expect(s.session!.pages[1].sourceUri).toBe(s.session!.pages[0].sourceUri);
  });

  it('invalidates processed output when crop, rotation or filter change', () => {
    let s = sessionReducer(withPages('a'), {
      type: 'page/setProcessed',
      pageId: 'a',
      processedUri: 'file:///x.jpg',
    });
    expect(s.session!.pages[0].status).toBe('ready');
    s = sessionReducer(s, { type: 'page/setFilter', pageId: 'a', filter: 'grayscale' });
    expect(s.session!.pages[0].processedUri).toBeUndefined();
    s = sessionReducer(s, {
      type: 'page/setProcessed',
      pageId: 'a',
      processedUri: 'file:///y.jpg',
    });
    s = sessionReducer(s, { type: 'page/setRotation', pageId: 'a', rotation: 90 });
    expect(s.session!.pages[0].processedUri).toBeUndefined();
  });

  it('never mutates the original source reference', () => {
    let s = withPages('a');
    const src = s.session!.pages[0].sourceUri;
    s = sessionReducer(s, {
      type: 'page/setProcessed',
      pageId: 'a',
      processedUri: 'file:///out.jpg',
    });
    expect(s.session!.pages[0].sourceUri).toBe(src);
  });

  it('discards the whole session', () => {
    expect(sessionReducer(withPages('a'), { type: 'session/discard' }).session).toBeNull();
  });
});

describe('helpers', () => {
  it('cycles rotation clockwise', () => {
    expect([0, 90, 180, 270].map(r => nextRotation(r as 0 | 90 | 180 | 270))).toEqual([
      90, 180, 270, 0,
    ]);
  });

  it('builds a storage-safe default title', () => {
    expect(defaultDocumentTitle(new Date(2026, 11, 2, 9, 5))).toBe('Scan 2026-12-02 09.05');
    expect(validateFileName(defaultDocumentTitle(new Date())).ok).toBe(true);
  });

  it.each([
    ['', false],
    ['   ', false],
    ['a/b', false],
    ['a\\b', false],
    ['what?', false],
    ['x\u0001', false],
    ['..', false],
    ['x'.repeat(121), false],
    ['Lease agreement', true],
    ['Invoice 2026-12', true],
  ])('validates file name %p → %p', (name, ok) => {
    expect(validateFileName(name).ok).toBe(ok);
  });

  it('strips a typed .pdf extension and surrounding spaces', () => {
    expect(validateFileName('  Report.PDF ')).toEqual({ ok: true, value: 'Report' });
  });
});

describe('crop → filter pipeline state', () => {
  const quad = {
    topLeft: { x: 10, y: 10 },
    topRight: { x: 900, y: 20 },
    bottomRight: { x: 890, y: 1300 },
    bottomLeft: { x: 15, y: 1290 },
  };

  it('applyCrop sets the master and invalidates the previous output', () => {
    let s = sessionReducer(withPages('a'), {
      type: 'page/setProcessed',
      pageId: 'a',
      processedUri: 'file:///old.jpg',
      key: 'k',
    });
    s = sessionReducer(s, {
      type: 'page/applyCrop',
      pageId: 'a',
      corners: quad,
      croppedUri: 'file:///crop.jpg',
    });
    const p = s.session!.pages[0];
    expect(p.croppedUri).toBe('file:///crop.jpg');
    expect(p.corners).toEqual(quad);
    expect(p.processedUri).toBeUndefined();
    expect(p.sourceUri).toBe('content://media/picker/a'); // original untouched
  });

  it('outputKey changes with master, filter and rotation (staleness detection)', () => {
    const base = {
      sourceUri: 's',
      croppedUri: 'c',
      filter: 'enhanced' as const,
      rotation: 0 as const,
    };
    const k = outputKey(base);
    expect(outputKey({ ...base, filter: 'blackWhite' })).not.toBe(k);
    expect(outputKey({ ...base, rotation: 90 })).not.toBe(k);
    expect(outputKey({ ...base, croppedUri: 'c2' })).not.toBe(k);
    expect(outputKey({ ...base })).toBe(k);
  });

  it('setProcessed records which output it is', () => {
    const s = sessionReducer(withPages('a'), {
      type: 'page/setProcessed',
      pageId: 'a',
      processedUri: 'file:///p.jpg',
      key: 'K',
    });
    expect(s.session!.pages[0].processedKey).toBe('K');
    expect(s.session!.pages[0].status).toBe('ready');
  });
});
