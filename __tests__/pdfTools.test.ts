import type { LibraryDoc } from '../src/domain/library';
import {
  canSaveNewVersion,
  clampOffset,
  COMPRESS_LEVELS,
  compressionWorthwhile,
  compressSources,
  editSources,
  estimatePdfBytes,
  extractSources,
  extractTitle,
  formatPageRanges,
  initialEditPages,
  isUnchanged,
  mergeSources,
  mergeTitle,
  moveItem,
  normalizeRotation,
  normalizeStamp,
  parseJumpPage,
  parsePageRanges,
  removePage,
  rotatePage,
  splitJobs,
  togglePage,
  toolEligibility,
  withStamps,
  zoomAround,
} from '../src/domain/pdfTools';
import { enqueue, type OutboxOp } from '../src/domain/sync';

const doc = (p: Partial<LibraryDoc> = {}): LibraryDoc => ({
  id: 'd1',
  title: 'Lease',
  kind: 'pdf',
  mimeType: 'application/pdf',
  fileUri: 'file:///lib/a.pdf',
  pageCount: 4,
  byteSize: 4_000_000,
  createdAt: 1,
  updatedAt: 1,
  sync: 'synced',
  ...p,
});

describe('page ranges', () => {
  it('parses singles, ranges and open ends into sorted unique 0-based pages', () => {
    expect(parsePageRanges('1-3, 5', 10)).toEqual({ ok: true, pages: [0, 1, 2, 4] });
    expect(parsePageRanges('8-', 10)).toEqual({ ok: true, pages: [7, 8, 9] });
    expect(parsePageRanges('-2', 10)).toEqual({ ok: true, pages: [0, 1] });
    expect(parsePageRanges(' 3 , 3, 2–3 ', 10)).toEqual({ ok: true, pages: [1, 2] });
    expect(parsePageRanges('1;4', 4)).toEqual({ ok: true, pages: [0, 3] });
  });

  it('rejects empty, malformed, reversed and out-of-range input', () => {
    expect(parsePageRanges('', 5).ok).toBe(false);
    expect(parsePageRanges('a', 5).ok).toBe(false);
    expect(parsePageRanges('-', 5).ok).toBe(false);
    expect(parsePageRanges('0', 5).ok).toBe(false);
    expect(parsePageRanges('6', 5).ok).toBe(false);
    expect(parsePageRanges('4-2', 5)).toEqual({ ok: false, reason: 'Write “4-2” as 2-4.' });
  });

  it('formats selections compactly and round-trips', () => {
    expect(formatPageRanges([4, 0, 1, 2, 2])).toBe('1-3, 5');
    expect(formatPageRanges([])).toBe('');
    const r = parsePageRanges(formatPageRanges([0, 2, 3, 9]), 10);
    expect(r).toEqual({ ok: true, pages: [0, 2, 3, 9] });
  });

  it('toggles pages keeping the selection sorted', () => {
    expect(togglePage([3, 1], 2)).toEqual([1, 2, 3]);
    expect(togglePage([1, 2, 3], 2)).toEqual([1, 3]);
  });
});

describe('source lists per tool', () => {
  it('merge: all pages of each document in order, skipping empty ones', () => {
    expect(
      mergeSources([
        { uri: 'a', pageCount: 2 },
        { uri: 'b', pageCount: 0 },
        { uri: 'c', pageCount: 1 },
      ]),
    ).toEqual([
      {
        uri: 'a',
        pages: [
          { index: 0, rotation: 0 },
          { index: 1, rotation: 0 },
        ],
      },
      { uri: 'c', pages: [{ index: 0, rotation: 0 }] },
    ]);
  });

  it('extract: one source with the selected pages in document order', () => {
    expect(extractSources('a', [3, 1, 3])).toEqual([
      {
        uri: 'a',
        pages: [
          { index: 1, rotation: 0 },
          { index: 3, rotation: 0 },
        ],
      },
    ]);
    expect(extractSources('a', [])).toEqual([]);
  });

  it('split: one job per selected page', () => {
    expect(splitJobs('a', [2, 0])).toEqual([
      [{ uri: 'a', pages: [{ index: 0, rotation: 0 }] }],
      [{ uri: 'a', pages: [{ index: 2, rotation: 0 }] }],
    ]);
  });

  it('compress: every page unchanged', () => {
    expect(compressSources('a', 3)[0]!.pages.map(p => p.index)).toEqual([0, 1, 2]);
    expect(compressSources('a', 0)).toEqual([]);
  });

  it('edit: rotate, reorder and delete map to the output order', () => {
    let pages = initialEditPages(3);
    expect(isUnchanged(pages, 3)).toBe(true);
    pages = rotatePage(pages, 'p1', 90);
    pages = rotatePage(pages, 'p2', -90);
    pages = moveItem(pages, 2, 0);
    pages = removePage(pages, 'p0');
    expect(isUnchanged(pages, 3)).toBe(false);
    expect(editSources('a', pages)).toEqual([
      {
        uri: 'a',
        pages: [
          { index: 2, rotation: 270 },
          { index: 1, rotation: 90 },
        ],
      },
    ]);
    expect(editSources('a', [])).toEqual([]);
  });

  it('normalises rotations and clamps moves', () => {
    expect(normalizeRotation(-90)).toBe(270);
    expect(normalizeRotation(450)).toBe(90);
    expect(normalizeRotation(360)).toBe(0);
    expect(moveItem(['a', 'b'], 0, 9)).toEqual(['b', 'a']);
    const same = ['a', 'b'];
    expect(moveItem(same, 5, 0)).toBe(same);
  });
});

describe('stamps', () => {
  it('normalises stamps into the page and drops degenerate ones', () => {
    const s = normalizeStamp({ uri: 's', x: 0.8, y: -0.1, width: 0.5, height: 0.2 })!;
    expect(s).toMatchObject({ uri: 's', x: 0.8, y: 0, height: 0.2 });
    expect(s.width).toBeCloseTo(0.2);
    expect(normalizeStamp({ uri: 's', x: 0.2, y: 0.2, width: 0, height: 0.1 })).toBeNull();
    expect(normalizeStamp({ uri: 's', x: NaN, y: 0, width: 0.1, height: 0.1 })).toBeNull();
    expect(normalizeStamp({ uri: '', x: 0, y: 0, width: 0.1, height: 0.1 })).toBeNull();
  });

  it('attaches stamps by output page position across sources', () => {
    const sources = mergeSources([
      { uri: 'a', pageCount: 1 },
      { uri: 'b', pageCount: 2 },
    ]);
    const sig = { uri: 'file:///sig.png', x: 0.6, y: 0.85, width: 0.3, height: 0.08 };
    const out = withStamps(sources, { 2: [sig], 0: [{ ...sig, width: 0 }] });
    expect(out[0]!.pages[0]).toEqual({ index: 0, rotation: 0 }); // invalid stamp dropped
    expect(out[1]!.pages[0]).toEqual({ index: 0, rotation: 0 });
    expect(out[1]!.pages[1]).toEqual({ index: 1, rotation: 0, stamps: [sig] });
    expect(sources[1]!.pages[1]).toEqual({ index: 1, rotation: 0 }); // input not mutated
  });
});

describe('compress estimate', () => {
  it('is smaller for the Smaller level and scales with pages', () => {
    const balanced = estimatePdfBytes(10, COMPRESS_LEVELS.balanced);
    const smaller = estimatePdfBytes(10, COMPRESS_LEVELS.smaller);
    expect(smaller).toBeLessThan(balanced);
    expect(estimatePdfBytes(20, COMPRESS_LEVELS.balanced)).toBeGreaterThan(balanced * 1.9);
    // ~A4 page at 150 dpi / q75 lands in the low hundreds of KB.
    const perPage = estimatePdfBytes(1, COMPRESS_LEVELS.balanced);
    expect(perPage).toBeGreaterThan(100_000);
    expect(perPage).toBeLessThan(600_000);
  });

  it('flags compressions that save less than 10 %', () => {
    expect(compressionWorthwhile(1000, 950)).toBe(false);
    expect(compressionWorthwhile(1000, 500)).toBe(true);
  });
});

describe('titles and eligibility', () => {
  it('builds result titles within the length limit', () => {
    expect(mergeTitle(['A', 'B', 'C'])).toBe('A + 2 more');
    expect(mergeTitle(['A'])).toBe('A');
    expect(extractTitle('Lease', [0, 1, 2])).toBe('Lease (pages 1-3)');
    expect(extractTitle('Lease', [4])).toBe('Lease (page 5)');
    expect(mergeTitle(['x'.repeat(200), 'y']).length).toBeLessThanOrEqual(120);
  });

  it('only local PDFs with pages are eligible', () => {
    expect(toolEligibility(doc())).toBe('ok');
    expect(toolEligibility(doc({ kind: 'image' }))).toBe('notPdf');
    expect(toolEligibility(doc({ fileUri: undefined }))).toBe('cloudOnly');
    expect(toolEligibility(doc({ pageCount: 0 }))).toBe('empty');
  });

  it('blocks "new version" only while an upload of the document is transferring', () => {
    const queued: OutboxOp & { versionId?: string } = {
      opId: 'o',
      type: 'upload',
      docId: 'd1',
      attempts: 0,
    };
    expect(canSaveNewVersion(doc(), []).ok).toBe(true);
    expect(canSaveNewVersion(doc(), [queued]).ok).toBe(true);
    expect(canSaveNewVersion(doc(), [{ ...queued, versionId: 'v' }]).ok).toBe(false);
    expect(canSaveNewVersion(doc({ fileUri: undefined }), []).ok).toBe(false);
  });
});

describe('outbox: new versions', () => {
  const op = (p: Partial<Extract<OutboxOp, { type: 'upload' }>> = {}): OutboxOp => ({
    opId: 'x',
    type: 'upload',
    docId: 'd1',
    attempts: 0,
    ...p,
  });

  it('queues a new-version upload', () => {
    expect(enqueue([], op({ newVersion: true, baseTitle: 'Lease' }))).toEqual([
      op({ newVersion: true, baseTitle: 'Lease' }),
    ]);
  });

  it('marks a queued plain upload as a new version instead of adding a second upload', () => {
    const out = enqueue([op({ opId: 'a' })], op({ opId: 'b', newVersion: true, baseTitle: 'T' }));
    expect(out).toEqual([op({ opId: 'a', newVersion: true, baseTitle: 'T' })]);
  });

  it('keeps one upload per document', () => {
    const first = [op({ opId: 'a', newVersion: true, baseTitle: 'T' })];
    expect(enqueue(first, op({ opId: 'b' }))).toBe(first);
  });
});

describe('viewer maths', () => {
  it('parses jump-to-page input', () => {
    expect(parseJumpPage('3', 12)).toBe(2);
    expect(parseJumpPage(' 12 ', 12)).toBe(11);
    expect(parseJumpPage('0', 12)).toBeNull();
    expect(parseJumpPage('13', 12)).toBeNull();
    expect(parseJumpPage('2.5', 12)).toBeNull();
  });

  it('keeps the focal point fixed while zooming and clamps panning', () => {
    // Point 100 px right of centre stays put when zooming 1x -> 2x.
    const t = zoomAround(100, 0, 1, 2);
    expect(t).toBe(-100);
    expect(100).toBe(t + 2 * (100 - 0)); // screen = t + s * contentOffset
    expect(clampOffset(500, 300, 400, 2)).toBe(100);
    expect(clampOffset(-500, 300, 400, 2)).toBe(-100);
    expect(clampOffset(50, 300, 400, 1)).toBe(0);
  });
});
