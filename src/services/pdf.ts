import { DeviceEventEmitter } from 'react-native';
import NativePdf from '../native/specs/NativeFolioPdf';
import type { ExportQuality, PageOrientation, PageSize } from '../domain/types';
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

/** Starts a native compose job with real per-page progress and cancellation. */
export function startCompose(imageUris: string[], o: PdfLayoutOptions): ComposeJob {
  const jobId = newId();
  const listeners = new Set<(p: PdfProgress) => void>();
  let last: PdfProgress = { done: 0, total: imageUris.length };
  const sub = DeviceEventEmitter.addListener(
    'FolioPdfProgress',
    (e: { jobId: string; done: number; total: number }) => {
      if (e.jobId === jobId) {
        last = { done: e.done, total: e.total };
        listeners.forEach(l => l(last));
      }
    },
  );
  const promise = NativePdf.compose(
    imageUris,
    { pageSize: o.pageSize, quality: o.quality, orientation: o.orientation },
    jobId,
  )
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

export const deleteStagedFile = (uri: string) => NativePdf.deleteFile(uri).catch(() => {});

export const renderPdfPage = (pdfUri: string, index: number, width: number) =>
  NativePdf.renderPage(pdfUri, index, width);

export const getPdfPageCount = (pdfUri: string) => NativePdf.getPageCount(pdfUri);
