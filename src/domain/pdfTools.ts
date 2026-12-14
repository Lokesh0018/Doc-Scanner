/**
 * PDF tools (merge, extract/split, edit pages, compress) as pure functions: every tool is just a
 * different list of source pages handed to the native `editPdf` job (services/pdf.ts startEdit).
 * Page indices here are 0-based; anything shown to people is 1-based.
 */
import type { LibraryDoc } from './library';
import type { OutboxOp } from './sync';

export type PageRotation = 0 | 90 | 180 | 270;
/** Image placed on the final (rotated) page; fractions 0–1 of the page, origin top-left. */
export type ToolStamp = { uri: string; x: number; y: number; width: number; height: number };
export type ToolPage = { index: number; rotation: number; stamps?: ToolStamp[] };
export type ToolSource = { uri: string; pages: ToolPage[] };
export type ToolOptions = { dpi: number; quality: number; pageSize: 'source' };

/** Merge, extract and page edits: close to the scanner's "Balanced" export. */
export const EDIT_OPTIONS: ToolOptions = { dpi: 200, quality: 82, pageSize: 'source' };

export type CompressLevel = 'balanced' | 'smaller';
export const COMPRESS_LEVELS: Record<CompressLevel, ToolOptions & { label: string }> = {
  balanced: { label: 'Balanced', dpi: 150, quality: 75, pageSize: 'source' },
  smaller: { label: 'Smaller', dpi: 110, quality: 60, pageSize: 'source' },
};

/** Shown on every tool screen: pages are re-rendered as images. */
export const IMAGE_PAGES_NOTICE =
  'Pages are saved as images; text in the result won’t be selectable.';

export const MAX_TITLE = 120;

// ---------- page selection ----------

export type RangeParse = { ok: true; pages: number[] } | { ok: false; reason: string };

/**
 * Parses "1-3, 5, 8-" (1-based, inclusive; "8-" = to the end, "-3" = from the start) into sorted,
 * unique 0-based page indices.
 */
export function parsePageRanges(input: string, pageCount: number): RangeParse {
  const text = input.trim();
  if (!text) {
    return { ok: false, reason: 'Enter pages, for example 1-3, 5.' };
  }
  const set = new Set<number>();
  for (const raw of text.split(/[,;]+/)) {
    const part = raw.trim().replace(/[–—]/g, '-').replace(/\s+/g, '');
    if (!part) {
      continue;
    }
    const m = /^(\d*)-(\d*)$/.exec(part);
    let from: number;
    let to: number;
    if (m) {
      if (!m[1] && !m[2]) {
        return { ok: false, reason: `“${raw.trim()}” isn’t a page range.` };
      }
      from = m[1] ? Number(m[1]) : 1;
      to = m[2] ? Number(m[2]) : pageCount;
    } else if (/^\d+$/.test(part)) {
      from = to = Number(part);
    } else {
      return { ok: false, reason: `“${raw.trim()}” isn’t a page number or range.` };
    }
    if (from < 1 || to < 1 || from > pageCount || to > pageCount) {
      return {
        ok: false,
        reason: `This document has ${pageCount} ${pageCount === 1 ? 'page' : 'pages'}.`,
      };
    }
    if (from > to) {
      return { ok: false, reason: `Write “${raw.trim()}” as ${to}-${from}.` };
    }
    for (let p = from; p <= to; p++) {
      set.add(p - 1);
    }
  }
  if (set.size === 0) {
    return { ok: false, reason: 'Enter pages, for example 1-3, 5.' };
  }
  return { ok: true, pages: [...set].sort((a, b) => a - b) };
}

/** 0-based indices → "1-3, 5" (1-based, compact, re-parseable). */
export function formatPageRanges(indices: number[]): string {
  const sorted = [...new Set(indices)].sort((a, b) => a - b);
  const parts: string[] = [];
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) {
      j++;
    }
    const a = sorted[i]! + 1;
    const b = sorted[j]! + 1;
    parts.push(a === b ? `${a}` : `${a}-${b}`);
    i = j + 1;
  }
  return parts.join(', ');
}

export const allPages = (count: number) => Array.from({ length: Math.max(0, count) }, (_, i) => i);

/** Adds or removes one page from a selection; result stays sorted. */
export function togglePage(selected: number[], index: number): number[] {
  return selected.includes(index)
    ? selected.filter(i => i !== index)
    : [...selected, index].sort((a, b) => a - b);
}

// ---------- source lists per tool ----------

const pagesOf = (indices: number[]): ToolPage[] => indices.map(index => ({ index, rotation: 0 }));

/** Merge: every page of every document, in the chosen document order. */
export function mergeSources(docs: { uri: string; pageCount: number }[]): ToolSource[] {
  return docs
    .filter(d => d.pageCount > 0)
    .map(d => ({ uri: d.uri, pages: pagesOf(allPages(d.pageCount)) }));
}

/** Extract: the selected pages, in document order, as one new document. */
export function extractSources(uri: string, selected: number[]): ToolSource[] {
  const pages = [...new Set(selected)].sort((a, b) => a - b);
  return pages.length ? [{ uri, pages: pagesOf(pages) }] : [];
}

/** Split: one job (one new document) per selected page. */
export function splitJobs(uri: string, selected: number[]): ToolSource[][] {
  return [...new Set(selected)]
    .sort((a, b) => a - b)
    .map(index => [{ uri, pages: [{ index, rotation: 0 }] }]);
}

/** Compress: every page, unchanged, at a lower resolution/quality (see COMPRESS_LEVELS). */
export const compressSources = (uri: string, pageCount: number): ToolSource[] =>
  pageCount > 0 ? [{ uri, pages: pagesOf(allPages(pageCount)) }] : [];

// ---------- stamps (signatures) ----------

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * Normalises a stamp rectangle to lie inside the page (fractions 0–1). Returns null when it is
 * degenerate (no area) or not finite, so it is never sent to the native job.
 */
export function normalizeStamp(s: ToolStamp): ToolStamp | null {
  const vals = [s.x, s.y, s.width, s.height];
  if (!s.uri || vals.some(v => !Number.isFinite(v))) {
    return null;
  }
  const x = clamp01(s.x);
  const y = clamp01(s.y);
  const width = Math.min(1 - x, Math.max(0, s.width));
  const height = Math.min(1 - y, Math.max(0, s.height));
  return width > 0 && height > 0 ? { uri: s.uri, x, y, width, height } : null;
}

/**
 * Adds stamps to output pages: `byOutputPage[i]` (position in the flattened output, 0-based) is
 * appended to that page's stamps. Invalid stamps are dropped; sources are copied, not mutated.
 */
export function withStamps(
  sources: ToolSource[],
  byOutputPage: Record<number, ToolStamp[]>,
): ToolSource[] {
  let n = 0;
  return sources.map(src => ({
    uri: src.uri,
    pages: src.pages.map(p => {
      const extra = (byOutputPage[n++] ?? [])
        .map(normalizeStamp)
        .filter((s): s is ToolStamp => !!s);
      const stamps = [...(p.stamps ?? []), ...extra];
      return stamps.length ? { ...p, stamps } : { index: p.index, rotation: p.rotation };
    }),
  }));
}

// ---------- page editor (rotate / reorder / delete) ----------

export type EditablePage = { key: string; index: number; rotation: PageRotation };

export const initialEditPages = (count: number): EditablePage[] =>
  allPages(count).map(index => ({ key: `p${index}`, index, rotation: 0 }));

export const normalizeRotation = (deg: number): PageRotation =>
  ((((Math.round(deg / 90) * 90) % 360) + 360) % 360) as PageRotation;

export const rotatePage = (pages: EditablePage[], key: string, delta: 90 | -90) =>
  pages.map(p => (p.key === key ? { ...p, rotation: normalizeRotation(p.rotation + delta) } : p));

export const removePage = (pages: EditablePage[], key: string) => pages.filter(p => p.key !== key);

/** Moves one item (array copy); out-of-range targets are clamped. */
export function moveItem<T>(items: T[], from: number, to: number): T[] {
  if (from < 0 || from >= items.length) {
    return items;
  }
  const target = Math.max(0, Math.min(items.length - 1, to));
  if (target === from) {
    return items;
  }
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(target, 0, moved!);
  return next;
}

export const editSources = (uri: string, pages: EditablePage[]): ToolSource[] =>
  pages.length ? [{ uri, pages: pages.map(p => ({ index: p.index, rotation: p.rotation })) }] : [];

/** True when the edit would reproduce the original page order with no rotation or deletion. */
export const isUnchanged = (pages: EditablePage[], pageCount: number) =>
  pages.length === pageCount && pages.every((p, i) => p.index === i && p.rotation === 0);

// ---------- compress estimate ----------

const A4_PT = { w: 595.276, h: 841.89 };

/**
 * Rough JPEG size per pixel for document pages at a given quality (calibrated on scanned A4
 * pages: mostly white with text). Real results vary with content; the screen shows the real size
 * after the job runs.
 */
const bytesPerPixel = (quality: number) => 0.02 + 0.18 * (quality / 100) ** 2;

/** Estimated output size for re-rendering `pageCount` pages (A4 assumed) at `o`. */
export function estimatePdfBytes(
  pageCount: number,
  o: { dpi: number; quality: number },
  pagePt: { w: number; h: number } = A4_PT,
): number {
  const px = (((pagePt.w / 72) * o.dpi * pagePt.h) / 72) * o.dpi;
  const perPage = px * bytesPerPixel(o.quality) + 400; // + page/image object overhead
  return Math.round(Math.max(1, pageCount) * perPage + 1024);
}

/** Estimate is "not worth it" when it saves less than 10 %. */
export const compressionWorthwhile = (originalBytes: number, estimateBytes: number) =>
  estimateBytes < originalBytes * 0.9;

// ---------- titles ----------

export const clampTitle = (s: string) => {
  const t = s.trim().replace(/\s+/g, ' ');
  return t.length <= MAX_TITLE ? t : t.slice(0, MAX_TITLE).trimEnd();
};

export function mergeTitle(titles: string[]): string {
  if (titles.length === 0) {
    return 'Merged PDF';
  }
  const rest = titles.length - 1;
  return clampTitle(rest > 0 ? `${titles[0]} + ${rest} more` : titles[0]!);
}

export const extractTitle = (title: string, selected: number[]) =>
  clampTitle(
    `${title} (${selected.length === 1 ? 'page' : 'pages'} ${formatPageRanges(selected)})`,
  );

export const splitTitle = (title: string, index: number) =>
  clampTitle(`${title} - page ${index + 1}`);

export const editedTitle = (title: string) => clampTitle(`${title} (edited)`);
export const compressedTitle = (title: string) => clampTitle(`${title} (compressed)`);

// ---------- eligibility ----------

export type Eligibility = 'ok' | 'notPdf' | 'cloudOnly' | 'empty';

/** Tools work on PDFs stored on this phone. */
export function toolEligibility(doc: LibraryDoc): Eligibility {
  if (doc.kind !== 'pdf') {
    return 'notPdf';
  }
  if (!doc.fileUri) {
    return 'cloudOnly';
  }
  return doc.pageCount > 0 ? 'ok' : 'empty';
}

/** Library PDFs offered for merging (cloud-only ones are listed but must be downloaded first). */
export const mergeCandidates = (docs: LibraryDoc[]) =>
  docs.filter(d => {
    const e = toolEligibility(d);
    return e === 'ok' || e === 'cloudOnly';
  });

/**
 * Whether the document's content can be replaced now ("Save as new version"). Not while an upload
 * of it is already transferring (its version id is fixed): the person can save a copy instead.
 */
export function canSaveNewVersion(
  doc: LibraryDoc,
  outbox: (OutboxOp & { versionId?: string })[],
): { ok: true } | { ok: false; reason: string } {
  if (toolEligibility(doc) !== 'ok') {
    return { ok: false, reason: 'Download this document first.' };
  }
  const uploading = outbox.some(o => o.type === 'upload' && o.docId === doc.id && !!o.versionId);
  return uploading
    ? {
        ok: false,
        reason: 'This document is still uploading. Save a copy, or try again once it’s synced.',
      }
    : { ok: true };
}

// ---------- viewer ----------

/** "7" → 6 (0-based) when within 1..pageCount; otherwise null. */
export function parseJumpPage(input: string, pageCount: number): number | null {
  const t = input.trim();
  if (!/^\d+$/.test(t)) {
    return null;
  }
  const n = Number(t);
  return n >= 1 && n <= pageCount ? n - 1 : null;
}

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 5;
export const DOUBLE_TAP_ZOOM = 2.5;

export const clampZoom = (s: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, s));

/**
 * Largest pan offset (from centre) along one axis for content of `content` size shown in a
 * `viewport` at `scale` (transform origin = view centre). 0 when the scaled content fits.
 */
export const maxOffset = (content: number, viewport: number, scale: number) =>
  Math.max(0, (content * scale - viewport) / 2);

export const clampOffset = (t: number, content: number, viewport: number, scale: number) => {
  const m = maxOffset(content, viewport, scale);
  return Math.min(m, Math.max(-m, t));
};

/**
 * New centre offset so the content point under `focus` (relative to the view centre) stays put
 * while the scale changes from `s0` (offset `t0`) to `s1`.
 */
export const zoomAround = (focus: number, t0: number, s0: number, s1: number) =>
  focus - (s1 / s0) * (focus - t0);

// ---------- document picker (Tools tab) ----------

/** Tools that start from one chosen PDF (Tools tab → document picker). */
export type SingleDocTool = 'extract' | 'edit' | 'compress' | 'sign' | 'view';

export const SINGLE_DOC_TOOL_TITLE: Record<SingleDocTool, string> = {
  extract: 'Extract / split pages',
  edit: 'Edit pages',
  compress: 'Compress',
  sign: 'Sign a PDF',
  view: 'View',
};

/**
 * PDFs offered by the document picker: on this phone or downloadable from the cloud, filtered by
 * title (case-insensitive), favourites first, then most recently changed.
 */
export function pickerDocs(docs: LibraryDoc[], query: string): LibraryDoc[] {
  const needle = query.trim().toLocaleLowerCase();
  return mergeCandidates(docs)
    .filter(d => !needle || d.title.toLocaleLowerCase().includes(needle))
    .sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite) || b.updatedAt - a.updatedAt);
}

/** Where a picked document goes for each tool (route name + params). */
export function singleDocToolRoute(
  tool: SingleDocTool,
  id: string,
):
  | { name: 'PdfPages'; params: { id: string; mode: 'extract' | 'edit' } }
  | { name: 'PdfCompress' | 'PdfSign' | 'PdfViewer'; params: { id: string } } {
  switch (tool) {
    case 'extract':
    case 'edit':
      return { name: 'PdfPages', params: { id, mode: tool } };
    case 'compress':
      return { name: 'PdfCompress', params: { id } };
    case 'sign':
      return { name: 'PdfSign', params: { id } };
    case 'view':
      return { name: 'PdfViewer', params: { id } };
  }
}
