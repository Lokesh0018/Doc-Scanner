/**
 * Minimal PDF 1.4 writer: one JPEG image per page (DCTDecode XObject, embedded as-is, no re-encoding).
 * Every page has its own size in points and its own image placement, so mixed page sizes and
 * orientations survive merges and edits. Byte offsets in the xref table are exact.
 */

export type PdfImagePage = {
  /** Baseline or progressive JFIF/JPEG bytes (as produced by canvas.toBlob('image/jpeg')). */
  jpeg: Blob | Uint8Array;
  /** Image size in pixels. */
  pxWidth: number;
  pxHeight: number;
  /** Page size in points (1/72 inch). */
  pageWidth: number;
  pageHeight: number;
  /** Image box in points, origin top-left of the page. Defaults to the whole page. */
  box?: { x: number; y: number; width: number; height: number };
  /** Colour components in the JPEG: 3 (RGB, default) or 1 (grey). */
  components?: 1 | 3;
};

const enc = new TextEncoder();

/** Points with at most 3 decimals, no exponent, no trailing zeros. */
export function num(n: number): string {
  if (!Number.isFinite(n)) throw new Error('Invalid PDF number');
  const s = (Math.round(n * 1000) / 1000).toFixed(3).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
}

const byteLength = (p: Blob | Uint8Array) => (p instanceof Uint8Array ? p.byteLength : p.size);

/** Builds the PDF as a list of parts plus the exact total size (the bytes are never copied together). */
export function buildPdfParts(pages: PdfImagePage[]): { parts: (Uint8Array | Blob)[]; size: number } {
  if (!pages.length) throw new Error('A PDF needs at least one page');
  const parts: (Uint8Array | Blob)[] = [];
  const offsets: number[] = []; // offsets[objNo]
  let pos = 0;
  const push = (p: Uint8Array | Blob) => {
    parts.push(p);
    pos += byteLength(p);
  };
  const text = (s: string) => push(enc.encode(s));
  const obj = (no: number, body: string) => {
    offsets[no] = pos;
    text(`${no} 0 obj\n${body}\nendobj\n`);
  };

  text('%PDF-1.4\n');
  // Binary comment: tells transfer tools the file is binary.
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const pageObj = (i: number) => 3 + i * 3;
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] /Count ${pages.length} >>`);

  pages.forEach((p, i) => {
    const pn = pageObj(i);
    const W = p.pageWidth;
    const H = p.pageHeight;
    if (!(W > 0 && H > 0 && p.pxWidth > 0 && p.pxHeight > 0)) throw new Error(`Page ${i + 1} has no size`);
    const box = p.box ?? { x: 0, y: 0, width: W, height: H };
    obj(
      pn,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(W)} ${num(H)}] /Resources << /XObject << /Im0 ${pn + 2} 0 R >> /ProcSet [/PDF /ImageC /ImageB] >> /Contents ${pn + 1} 0 R >>`,
    );
    // PDF user space has its origin bottom-left; the box is given from the top-left.
    const content = `q ${num(box.width)} 0 0 ${num(box.height)} ${num(box.x)} ${num(H - box.y - box.height)} cm /Im0 Do Q`;
    obj(pn + 1, `<< /Length ${enc.encode(content).byteLength} >>\nstream\n${content}\nendstream`);
    const len = byteLength(p.jpeg);
    offsets[pn + 2] = pos;
    text(
      `${pn + 2} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${Math.round(p.pxWidth)} /Height ${Math.round(p.pxHeight)} /ColorSpace /${
        p.components === 1 ? 'DeviceGray' : 'DeviceRGB'
      } /BitsPerComponent 8 /Filter /DCTDecode /Length ${len} >>\nstream\n`,
    );
    push(p.jpeg);
    text('\nendstream\nendobj\n');
  });

  const size = 3 + pages.length * 3; // objects 0..size-1
  const xrefAt = pos;
  let xref = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let n = 1; n < size; n++) xref += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
  text(xref);
  text(`trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`);
  return { parts, size: pos };
}

export function buildPdf(pages: PdfImagePage[]): Blob {
  return new Blob(buildPdfParts(pages).parts as BlobPart[], { type: 'application/pdf' });
}

/** A4 portrait in points. */
export const A4_PT = { width: 595.276, height: 841.89 } as const;
