import { describe, expect, it } from 'vitest';
import { ID1_HEIGHT_MM, ID1_WIDTH_MM, defaultIdCardTitle, idCardSheetGeometry, mmToPx, placeImage } from '../src/lib/idcard';
import {
  COMPRESS_LEVELS,
  compressionWorthwhile,
  estimatePdfBytes,
  extractTitle,
  formatPageRanges,
  isUnchanged,
  initialEditPages,
  mergeTitle,
  moveItem,
  normalizeRotation,
  parsePageRanges,
  pdfFileName,
  rotatePage,
  sizeChange,
} from '../src/lib/pdftools';
import { A4_PT, buildPdf, buildPdfParts, num } from '../src/lib/pdfwrite';

// Smallest byte strings that look like JPEGs to the writer (it embeds bytes verbatim).
const fakeJpeg = (n: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(n).fill(0x41), 0xff, 0xd9]);

async function pdfText(pages: Parameters<typeof buildPdf>[0]) {
  const blob = buildPdf(pages);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return { blob, bytes, text: new TextDecoder('latin1').decode(bytes) };
}

describe('pdfwrite', () => {
  const pages = [
    { jpeg: fakeJpeg(10), pxWidth: 100, pxHeight: 141, pageWidth: A4_PT.width, pageHeight: A4_PT.height },
    { jpeg: new Blob([fakeJpeg(25)]), pxWidth: 300, pxHeight: 200, pageWidth: 842, pageHeight: 595.5, box: { x: 10, y: 20, width: 300, height: 200 } },
  ];

  it('writes header, catalog, page tree with /Count and one image XObject per page', async () => {
    const { text, blob } = await pdfText(pages);
    expect(text.startsWith('%PDF-1.4\n%')).toBe(true);
    expect(blob.type).toBe('application/pdf');
    expect(text).toContain('/Type /Catalog /Pages 2 0 R');
    expect(text).toMatch(/\/Kids \[3 0 R 6 0 R\] \/Count 2/);
    expect(text.match(/\/Subtype \/Image/g)).toHaveLength(2);
    expect(text).toContain('/Filter /DCTDecode');
    expect(text).toContain('/Width 300 /Height 200');
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
  });

  it('keeps each page size and converts the top-left box to PDF coordinates', async () => {
    const { text } = await pdfText(pages);
    expect(text).toContain('/MediaBox [0 0 595.276 841.89]');
    expect(text).toContain('/MediaBox [0 0 842 595.5]');
    expect(text).toContain('q 595.276 0 0 841.89 0 0 cm /Im0 Do Q');
    // y = 595.5 - 20 - 200
    expect(text).toContain('q 300 0 0 200 10 375.5 cm /Im0 Do Q');
  });

  it('has an xref whose entry count and byte offsets are exact', async () => {
    const { text, bytes } = await pdfText(pages);
    const startxref = Number(/startxref\n(\d+)\n%%EOF/.exec(text)![1]);
    expect(text.slice(startxref, startxref + 4)).toBe('xref');
    const head = /xref\n0 (\d+)\n/.exec(text.slice(startxref))!;
    const size = Number(head[1]);
    expect(size).toBe(3 + 2 * 3);
    expect(text).toContain(`/Size ${size} /Root 1 0 R`);
    const entries = text.slice(startxref + head[0].length).split('\n').slice(0, size);
    expect(entries[0]).toBe('0000000000 65535 f ');
    for (let n = 1; n < size; n++) {
      const off = Number(entries[n]!.slice(0, 10));
      expect(text.slice(off, off + `${n} 0 obj`.length)).toBe(`${n} 0 obj`);
    }
    expect(buildPdfParts(pages).size).toBe(bytes.byteLength);
  });

  it('stream /Length matches the embedded JPEG bytes', async () => {
    const { text } = await pdfText(pages);
    const m = /\/Length (\d+) >>\nstream\n/.exec(text.slice(text.indexOf('/Subtype /Image')))!;
    expect(Number(m[1])).toBe(fakeJpeg(10).byteLength);
  });

  it('rejects empty documents and formats numbers compactly', () => {
    expect(() => buildPdf([])).toThrow();
    expect(num(1)).toBe('1');
    expect(num(595.27559)).toBe('595.276');
    expect(num(-0.0001)).toBe('0');
  });
});

describe('ID card layout', () => {
  it('places true-size ID-1 cards centred on A4 at 300 dpi, front above back', () => {
    const g = idCardSheetGeometry(300);
    expect(g.pageWidth).toBe(2480);
    expect(g.pageHeight).toBe(3508);
    expect(g.cardWidth).toBe(mmToPx(ID1_WIDTH_MM, 300));
    expect(g.cardWidth).toBe(1011);
    expect(g.cardHeight).toBe(mmToPx(ID1_HEIGHT_MM, 300));
    expect(g.left).toBe(Math.round((2480 - 1011) / 2));
    expect(g.tops).toHaveLength(2);
    const [front, back] = g.tops as [number, number];
    expect(front).toBeLessThan(g.pageHeight / 2);
    expect(back).toBeGreaterThan(g.pageHeight / 2 - g.cardHeight);
    expect(back - front - g.cardHeight).toBe(mmToPx(30, 300));
    // Pair centred vertically (±1 px rounding).
    expect(Math.abs(front - (g.pageHeight - (back + g.cardHeight)))).toBeLessThanOrEqual(1);
  });
  it('one card sits where the front goes', () => {
    expect(idCardSheetGeometry(300, 1).tops).toEqual([idCardSheetGeometry(300, 2).tops[0]]);
  });
  it('fit keeps the whole photo, fill covers the card', () => {
    const box = { w: 1011, h: 638 };
    const fit = placeImage({ w: 2000, h: 2000 }, box, 'fit');
    expect(fit.h).toBeCloseTo(638);
    expect(fit.w).toBeCloseTo(638);
    expect(fit.x).toBeCloseTo((1011 - 638) / 2);
    const fill = placeImage({ w: 2000, h: 2000 }, box, 'fill');
    expect(fill.w).toBeCloseTo(1011);
    expect(fill.y).toBeLessThan(0);
  });
  it('titles the sheet with the date', () => {
    expect(defaultIdCardTitle(new Date(2026, 11, 4))).toBe('ID card 2026-12-04');
    expect(pdfFileName(defaultIdCardTitle(new Date(2026, 0, 9)))).toBe('ID card 2026-01-09.pdf');
  });
});

describe('page ranges', () => {
  it('parses lists, ranges and open ends into sorted unique 0-based pages', () => {
    expect(parsePageRanges('1-3, 5', 10)).toEqual({ ok: true, pages: [0, 1, 2, 4] });
    expect(parsePageRanges('8-', 10)).toEqual({ ok: true, pages: [7, 8, 9] });
    expect(parsePageRanges('-2; 2', 10)).toEqual({ ok: true, pages: [0, 1] });
    expect(parsePageRanges('3 – 4', 10)).toEqual({ ok: true, pages: [2, 3] });
  });
  it('explains bad input', () => {
    expect(parsePageRanges('', 5)).toMatchObject({ ok: false });
    expect(parsePageRanges('0', 5)).toMatchObject({ ok: false, reason: 'This document has 5 pages.' });
    expect(parsePageRanges('7', 5)).toMatchObject({ ok: false });
    expect(parsePageRanges('4-2', 5)).toMatchObject({ ok: false, reason: 'Write “4-2” as 2-4.' });
    expect(parsePageRanges('a', 5)).toMatchObject({ ok: false });
    expect(parsePageRanges('-', 5)).toMatchObject({ ok: false });
  });
  it('formats selections back compactly and round-trips', () => {
    expect(formatPageRanges([0, 1, 2, 4, 6, 7])).toBe('1-3, 5, 7-8');
    const r = parsePageRanges(formatPageRanges([9, 3, 4]), 10);
    expect(r).toEqual({ ok: true, pages: [3, 4, 9] });
  });
});

describe('page edits and titles', () => {
  it('rotates, reorders and detects no-op edits', () => {
    const p = initialEditPages(3);
    expect(isUnchanged(p, 3)).toBe(true);
    expect(rotatePage(p, 'p1', -90)[1]!.rotation).toBe(270);
    expect(normalizeRotation(450)).toBe(90);
    expect(moveItem(p, 0, 2).map(x => x.index)).toEqual([1, 2, 0]);
    expect(moveItem(p, 0, 99).map(x => x.index)).toEqual([1, 2, 0]);
    expect(isUnchanged(moveItem(p, 0, 1), 3)).toBe(false);
  });
  it('builds readable titles and safe file names', () => {
    expect(mergeTitle(['Lease', 'Annex', 'Letter'])).toBe('Lease + 2 more');
    expect(extractTitle('Lease', [0, 1, 2, 4])).toBe('Lease (pages 1-3, 5)');
    expect(pdfFileName('a/b: c?')).toBe('a-b- c-.pdf');
    expect(pdfFileName('Report.pdf')).toBe('Report.pdf');
  });
});

describe('compress size estimate', () => {
  it('grows with pages and shrinks with lower settings', () => {
    const b = estimatePdfBytes(10, COMPRESS_LEVELS.balanced);
    const s = estimatePdfBytes(10, COMPRESS_LEVELS.smaller);
    expect(s).toBeLessThan(b);
    expect(estimatePdfBytes(20, COMPRESS_LEVELS.balanced)).toBeGreaterThan(b);
    // A4 at 150 dpi ≈ 1240 × 1754 px ≈ 2.17 MP; ~0.12 B/px at q 0.75 → roughly 200–400 KB per page.
    const perPage = estimatePdfBytes(1, COMPRESS_LEVELS.balanced);
    expect(perPage).toBeGreaterThan(150_000);
    expect(perPage).toBeLessThan(500_000);
  });
  it('reports whether compression is worthwhile and the change', () => {
    expect(compressionWorthwhile(1000, 800)).toBe(true);
    expect(compressionWorthwhile(1000, 950)).toBe(false);
    expect(sizeChange(1000, 580)).toBe('42% smaller');
    expect(sizeChange(1000, 1200)).toBe('20% larger');
  });
});
