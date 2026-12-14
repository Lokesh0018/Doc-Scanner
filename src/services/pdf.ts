import { DeviceEventEmitter } from 'react-native';
import NativePdf, { type EditOptions, type EditSource } from '../native/specs/NativeFolioPdf';
import { idCardPaper, idCardSheetGeometry } from '../domain/idcard';
import type { ExportQuality, PageOrientation, PageSize } from '../domain/types';
import { composeIdCardPage } from './imaging';
import { newId } from '../utils/format';

export type PdfLayoutOptions = {
  pageSize: PageSize;
  quality: ExportQuality;
  orientation: PageOrientation;
};

export type ComposedPdf = { uri: string; pageCount: number; byteSize: number };
export type PdfProgress = { done: number; total: number };

export class PdfCancelledError extends Error {
  constructor() {
    super('Cancelled');
  }
}

export type ComposeJob = {
  promise: Promise<ComposedPdf>;
  cancel: () => void;
  /** Subscribe to page progress; returns an unsubscribe function. */
  onProgress: (cb: (p: PdfProgress) => void) => () => void;
};

/** Wraps one native job (compose or edit) with progress events and cancellation. */
function startNativeJob(total: number, start: (jobId: string) => Promise<ComposedPdf>): ComposeJob {
  const jobId = newId();
  const listeners = new Set<(p: PdfProgress) => void>();
  let last: PdfProgress = { done: 0, total };
  const sub = DeviceEventEmitter.addListener(
    'FolioPdfProgress',
    (e: { jobId: string; done: number; total: number }) => {
      if (e.jobId === jobId) {
        last = { done: e.done, total: e.total };
        listeners.forEach(l => l(last));
      }
    },
  );
  const promise = start(jobId)
    .catch(e => {
      throw (e as { code?: string })?.code === 'E_CANCELLED' ? new PdfCancelledError() : e;
    })
    .finally(() => sub.remove());
  return {
    promise,
    cancel: () => NativePdf.cancelCompose(jobId),
    onProgress: cb => {
      listeners.add(cb);
      cb(last);
      return () => listeners.delete(cb);
    },
  };
}

/** Starts a native compose job with real per-page progress and cancellation. */
export function startCompose(imageUris: string[], o: PdfLayoutOptions): ComposeJob {
  return startNativeJob(imageUris.length, jobId =>
    NativePdf.compose(
      imageUris,
      { pageSize: o.pageSize, quality: o.quality, orientation: o.orientation },
      jobId,
    ),
  );
}

/**
 * PDF tools job: re-renders the listed source pages (rotation applied, source page size kept)
 * into a new PDF in cache. The result must be added to the library (or deleted) by the caller.
 */
export function startEdit(sources: EditSource[], o: EditOptions): ComposeJob {
  const total = sources.reduce((n, s) => n + s.pages.length, 0);
  return startNativeJob(total, jobId => NativePdf.editPdf(sources, o, jobId));
}

/**
 * ID card mode: draws the 1–2 card images onto one true-size sheet, then builds a one-page PDF
 * from it. The sheet has exactly the page's aspect ratio (portrait), so PdfComposer's "contain"
 * placement puts it edge-to-edge with no margin: sheet pixels at `paper.dpi` map to real
 * millimetres on paper whatever quality (downsampling) is chosen.
 */
export function startIdCardCompose(imageUris: string[], o: PdfLayoutOptions): ComposeJob {
  const listeners = new Set<(p: PdfProgress) => void>();
  let last: PdfProgress = { done: 0, total: 1 };
  const emit = (p: PdfProgress) => {
    last = p;
    listeners.forEach(l => l(p));
  };
  let cancelled = false;
  let inner: ComposeJob | null = null;

  const run = async (): Promise<ComposedPdf> => {
    const count = imageUris.length === 1 ? 1 : 2;
    const geometry = idCardSheetGeometry(idCardPaper(o.pageSize), count);
    const sheet = await composeIdCardPage(imageUris.slice(0, count), geometry);
    try {
      if (cancelled) {
        throw new PdfCancelledError();
      }
      inner = startCompose([sheet.uri], { ...o, orientation: 'portrait' });
      const unsubscribe = inner.onProgress(emit);
      try {
        return await inner.promise;
      } finally {
        unsubscribe();
      }
    } finally {
      deleteStagedFile(sheet.uri); // intermediate sheet: the PDF holds its own copy
    }
  };

  const promise = run().catch(e => {
    throw cancelled ? new PdfCancelledError() : e;
  });
  return {
    promise,
    cancel: () => {
      cancelled = true;
      inner?.cancel();
    },
    onProgress: cb => {
      listeners.add(cb);
      cb(last);
      return () => listeners.delete(cb);
    },
  };
}

export const deleteStagedFile = (uri: string) => NativePdf.deleteFile(uri).catch(() => {});

export const renderPdfPage = (pdfUri: string, index: number, width: number) =>
  NativePdf.renderPage(pdfUri, index, width);

export const getPdfPageCount = (pdfUri: string) => NativePdf.getPageCount(pdfUri);
