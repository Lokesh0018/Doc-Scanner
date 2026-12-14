/**
 * Pure helpers for the web PDF tools (merge, extract/split, edit pages, compress).
 * Mirrors the phone's src/domain/pdfTools.ts. Page indices are 0-based; anything shown is 1-based.
 */

export type PageRotation = 0 | 90 | 180 | 270;
export type RenderOptions = { dpi: number; quality: number };

/** Merge, extract and page edits: close to the scanner's "Balanced" export. */
export const EDIT_OPTIONS: RenderOptions = { dpi: 200, quality: 0.82 };

export type CompressLevel = 'balanced' | 'smaller';
export const COMPRESS_LEVELS: Record<CompressLevel, RenderOptions & { label: string; hint: string }> = {
  balanced: { label: 'Balanced', hint: '150 dpi · good for reading and printing', dpi: 150, quality: 0.75 },
  smaller: { label: 'Smaller', hint: '110 dpi · smallest files for email', dpi: 110, quality: 0.6 },
};

/** Shown on every tool: pages are re-rendered as images. */
export const IMAGE_PAGES_NOTICE = 'Pages are saved as images; text in the result won’t be selectable.';

export const MAX_TITLE = 120;

// ---------- page selection ----------

export type RangeParse = { ok: true; pages: number[] } | { ok: false; reason: string };

/** Parses "1-3, 5, 8-" (1-based, inclusive; "8-" = to the end, "-3" = from the start) into sorted unique 0-based indices. */
export function parsePageRanges(input: string, pageCount: number): RangeParse {
  const text = input.trim();
  if (!text) return { ok: false, reason: 'Enter pages, for example 1-3, 5.' };
  const set = new Set<number>();
  for (const raw of text.split(/[,;]+/)) {
    const part = raw.trim().replace(/[–—]/g, '-').replace(/\s+/g, '');
    if (!part) continue;
    const m = /^(\d*)-(\d*)$/.exec(part);
    let from: number;
    let to: number;
    if (m) {
      if (!m[1] && !m[2]) return { ok: false, reason: `“${raw.trim()}” isn’t a page range.` };
      from = m[1] ? Number(m[1]) : 1;
      to = m[2] ? Number(m[2]) : pageCount;
    } else if (/^\d+$/.test(part)) {
      from = to = Number(part);
    } else {
      return { ok: false, reason: `“${raw.trim()}” isn’t a page number or range.` };
    }
    if (from < 1 || to < 1 || from > pageCount || to > pageCount) {
      return { ok: false, reason: `This document has ${pageCount} ${pageCount === 1 ? 'page' : 'pages'}.` };
    }
    if (from > to) return { ok: false, reason: `Write “${raw.trim()}” as ${to}-${from}.` };
    for (let p = from; p <= to; p++) set.add(p - 1);
  }
  if (set.size === 0) return { ok: false, reason: 'Enter pages, for example 1-3, 5.' };
  return { ok: true, pages: [...set].sort((a, b) => a - b) };
}

/** 0-based indices → "1-3, 5" (1-based, compact, re-parseable). */
export function formatPageRanges(indices: number[]): string {
  const sorted = [...new Set(indices)].sort((a, b) => a - b);
  const parts: string[] = [];
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j++;
    const a = sorted[i]! + 1;
    const b = sorted[j]! + 1;
    parts.push(a === b ? `${a}` : `${a}-${b}`);
    i = j + 1;
  }
  return parts.join(', ');
}

export const allPages = (count: number) => Array.from({ length: Math.max(0, count) }, (_, i) => i);

export function togglePage(selected: number[], index: number): number[] {
  return selected.includes(index) ? selected.filter(i => i !== index) : [...selected, index].sort((a, b) => a - b);
}

// ---------- page editor ----------

export type EditablePage = { key: string; index: number; rotation: PageRotation };

export const initialEditPages = (count: number): EditablePage[] => allPages(count).map(index => ({ key: `p${index}`, index, rotation: 0 }));

export const normalizeRotation = (deg: number): PageRotation => ((((Math.round(deg / 90) * 90) % 360) + 360) % 360) as PageRotation;

export const rotatePage = (pages: EditablePage[], key: string, delta: 90 | -90) =>
  pages.map(p => (p.key === key ? { ...p, rotation: normalizeRotation(p.rotation + delta) } : p));

export const removePage = (pages: EditablePage[], key: string) => pages.filter(p => p.key !== key);

/** Moves one item (array copy); out-of-range targets are clamped. */
export function moveItem<T>(items: T[], from: number, to: number): T[] {
  if (from < 0 || from >= items.length) return items;
  const target = Math.max(0, Math.min(items.length - 1, to));
  if (target === from) return items;
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(target, 0, moved!);
  return next;
}

export const isUnchanged = (pages: EditablePage[], pageCount: number) =>
  pages.length === pageCount && pages.every((p, i) => p.index === i && p.rotation === 0);

// ---------- compress estimate ----------

const A4 = { w: 595.276, h: 841.89 };

/** Rough JPEG bytes per pixel for document pages at quality q (0–1); calibrated on scanned A4 pages. */
const bytesPerPixel = (q: number) => 0.02 + 0.18 * q ** 2;

/** Estimated output size for re-rendering `pageCount` pages (A4 assumed) at `o`. */
export function estimatePdfBytes(pageCount: number, o: RenderOptions, pagePt: { w: number; h: number } = A4): number {
  const px = (pagePt.w / 72) * o.dpi * ((pagePt.h / 72) * o.dpi);
  const perPage = px * bytesPerPixel(o.quality) + 400; // + page/image object overhead
  return Math.round(Math.max(1, pageCount) * perPage + 1024);
}

/** Saving less than 10 % is not worth it. */
export const compressionWorthwhile = (originalBytes: number, resultBytes: number) => resultBytes < originalBytes * 0.9;

/** "−42 %" style change from original to result. */
export function sizeChange(originalBytes: number, resultBytes: number): string {
  if (!(originalBytes > 0)) return '';
  const pct = Math.round(((resultBytes - originalBytes) / originalBytes) * 100);
  return pct === 0 ? 'same size' : pct < 0 ? `${-pct}% smaller` : `${pct}% larger`;
}

// ---------- titles ----------

export const clampTitle = (s: string) => {
  const t = s.trim().replace(/\s+/g, ' ');
  return t.length <= MAX_TITLE ? t : t.slice(0, MAX_TITLE).trimEnd();
};

export function mergeTitle(titles: string[]): string {
  if (!titles.length) return 'Merged PDF';
  const rest = titles.length - 1;
  return clampTitle(rest > 0 ? `${titles[0]} + ${rest} more` : titles[0]!);
}

export const extractTitle = (title: string, selected: number[]) =>
  clampTitle(`${title} (${selected.length === 1 ? 'page' : 'pages'} ${formatPageRanges(selected)})`);
export const splitTitle = (title: string, index: number) => clampTitle(`${title} - page ${index + 1}`);
export const editedTitle = (title: string) => clampTitle(`${title} (edited)`);
export const compressedTitle = (title: string) => clampTitle(`${title} (compressed)`);

/** Title → safe file name ending in .pdf (the upload queue derives the document title from it). */
export function pdfFileName(title: string): string {
  const base = clampTitle(title).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/\.pdf$/i, '') || 'Document';
  return `${base}.pdf`;
}
