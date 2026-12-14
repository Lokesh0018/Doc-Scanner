import {
  defaultIdCardTitle,
  ID1_ASPECT,
  idCardPaper,
  idCardSheetGeometry,
  idCardStep,
  mmToPx,
  usesIdCardLayout,
} from '../src/domain/idcard';
import { parseStoredSession } from '../src/domain/persistence';
import { initialSessionState, sessionReducer } from '../src/domain/session';
import type { ScanPage } from '../src/domain/types';

const page = (id: string): ScanPage => ({
  id,
  sourceUri: `file:///data/user/0/com.folio.scanner/files/folio/originals/${id}.jpg`,
  width: 1000,
  height: 630,
  rotation: 0,
  filter: 'enhanced',
  status: 'imported',
});

describe('ID card sheet geometry', () => {
  it('draws on A4 at 300 dpi with true-size ID-1 card boxes', () => {
    const g = idCardSheetGeometry(idCardPaper('A4'), 2);
    expect(g.pageWidth).toBe(2480);
    expect(g.pageHeight).toBe(3508);
    expect(g.cardWidth).toBe(1011);
    expect(g.cardHeight).toBe(638);
    expect(ID1_ASPECT).toBeCloseTo(1.585, 3);
  });

  it('keeps the sheet aspect equal to the paper so the PDF places it edge-to-edge', () => {
    for (const size of ['A4', 'LETTER', 'ORIGINAL'] as const) {
      const paper = idCardPaper(size);
      const g = idCardSheetGeometry(paper, 2);
      expect(g.pageWidth / g.pageHeight).toBeCloseTo(paper.widthMm / paper.heightMm, 3);
      // Printed card width (mm) when the sheet fills the paper width.
      expect((g.cardWidth / g.pageWidth) * paper.widthMm).toBeCloseTo(85.6, 1);
      expect((g.cardHeight / g.pageHeight) * paper.heightMm).toBeCloseTo(54, 1);
    }
  });

  it('centres cards horizontally: front in the upper half, back in the lower half', () => {
    const g = idCardSheetGeometry(idCardPaper('A4'), 2);
    expect(g.left).toBe(Math.round((2480 - 1011) / 2));
    const [front, back] = g.tops;
    expect(front + g.cardHeight).toBeLessThanOrEqual(g.pageHeight / 2);
    expect(back).toBeGreaterThanOrEqual(g.pageHeight / 2);
    expect(back + g.cardHeight).toBeLessThanOrEqual(g.pageHeight);
    expect(back - (front + g.cardHeight)).toBe(mmToPx(30, 300));
  });

  it('places a single card where the front goes', () => {
    const one = idCardSheetGeometry(idCardPaper('A4'), 1);
    const two = idCardSheetGeometry(idCardPaper('A4'), 2);
    expect(one.tops).toEqual([two.tops[0]]);
  });

  it('uses the PDF "Original" DPI for the Original page size', () => {
    expect(idCardPaper('ORIGINAL').dpi).toBe(200);
    expect(idCardSheetGeometry(idCardPaper('ORIGINAL'), 1).cardWidth).toBe(674);
  });
});

describe('ID card session', () => {
  it('formats the default title', () => {
    expect(defaultIdCardTitle(new Date(2026, 11, 14, 9, 5))).toBe('ID card 2026-12-14');
  });

  it('labels camera steps', () => {
    expect(idCardStep(0)).toBe('front');
    expect(idCardStep(1)).toBe('back');
    expect(idCardStep(2)).toBe('done');
  });

  it('starts an ID session and keeps document sessions unchanged', () => {
    const id = sessionReducer(initialSessionState, {
      type: 'session/start',
      id: 's',
      title: 'ID card',
      now: 1,
      kind: 'idcard',
    });
    expect(id.session?.kind).toBe('idcard');
    const doc = sessionReducer(initialSessionState, {
      type: 'session/start',
      id: 's',
      title: 'Scan',
      now: 1,
    });
    expect(doc.session).not.toHaveProperty('kind');
  });

  it('uses the combined layout only for 1–2 pages of an ID session', () => {
    let s = sessionReducer(initialSessionState, {
      type: 'session/start',
      id: 's',
      title: 'ID card',
      now: 1,
      kind: 'idcard',
    });
    expect(usesIdCardLayout(s.session)).toBe(false);
    s = sessionReducer(s, { type: 'pages/add', pages: [page('front')] });
    expect(usesIdCardLayout(s.session)).toBe(true);
    s = sessionReducer(s, { type: 'pages/add', pages: [page('back')] });
    expect(usesIdCardLayout(s.session)).toBe(true);
    s = sessionReducer(s, { type: 'pages/add', pages: [page('extra')] });
    expect(usesIdCardLayout(s.session)).toBe(false);
    expect(usesIdCardLayout({ pages: [page('a')] })).toBe(false);
    expect(usesIdCardLayout(null)).toBe(false);
  });

  it('persists the kind and still loads sessions saved without it', () => {
    const base = { id: 's', title: 'T', createdAt: 1, pages: [page('a')] };
    expect(parseStoredSession(JSON.stringify({ ...base, kind: 'idcard' }))?.kind).toBe('idcard');
    expect(parseStoredSession(JSON.stringify(base))).not.toHaveProperty('kind');
    expect(parseStoredSession(JSON.stringify({ ...base, kind: 'bogus' }))).not.toHaveProperty(
      'kind',
    );
  });
});
