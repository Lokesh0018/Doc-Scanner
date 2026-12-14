import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export type ComposeOptions = {
  /** 'A4' | 'LETTER' | 'ORIGINAL' */
  pageSize: string;
  /** 'high' | 'balanced' | 'small' */
  quality: string;
  /** 'auto' | 'portrait' | 'landscape' */
  orientation: string;
};

export type ComposeResult = {
  /** file:// URI of the PDF in app-private cache. */
  uri: string;
  pageCount: number;
  byteSize: number;
};

export type RenderedPage = {
  uri: string;
  width: number;
  height: number;
};

/**
 * Image drawn onto an output page (e.g. a signature): a PNG (alpha respected) in app storage.
 * x/y/width/height are fractions (0–1) of the final, rotated page; origin top-left.
 */
export type EditStamp = {
  uri: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

/** One page to copy from a source PDF: 0-based index and clockwise rotation (0/90/180/270). */
export type EditPageRef = {
  index: number;
  rotation: number;
  /** Drawn after rotation, before JPEG encoding, in list order. */
  stamps?: EditStamp[];
};

export type EditSource = {
  /** file:// URI of a PDF in app storage (library or cache). */
  uri: string;
  pages: EditPageRef[];
};

export type EditOptions = {
  /** Render resolution for each page (72–300). */
  dpi: number;
  /** JPEG quality 30–95. */
  quality: number;
  /** Only 'source' is supported: each output page keeps its source page size in points. */
  pageSize: string;
};

export interface Spec extends TurboModule {
  /**
   * Builds a PDF from image URIs in order. Streams one page at a time (bounded memory).
   * Emits `FolioPdfProgress` device events `{jobId, done, total}`; `cancelCompose(jobId)` stops it
   * (rejects with E_CANCELLED and deletes the partial file).
   */
  compose(imageUris: string[], options: ComposeOptions, jobId: string): Promise<ComposeResult>;
  cancelCompose(jobId: string): void;
  /**
   * PDF tools (merge, extract, reorder/rotate/delete, compress): renders each listed source page
   * with PdfRenderer at `options.dpi`, applies its rotation and writes it as a JPEG page that keeps
   * the source page size. Streams one page at a time. Same progress event as `compose`;
   * `cancelCompose(jobId)` cancels it (rejects with E_CANCELLED, partial output deleted).
   */
  editPdf(sources: EditSource[], options: EditOptions, jobId: string): Promise<ComposeResult>;
  /** Deletes an app-managed file (no-op for anything outside app storage). */
  deleteFile(uri: string): Promise<void>;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
  getPageCount(pdfUri: string): Promise<number>;
  /** Renders one page of a PDF to a PNG in cache using the platform PdfRenderer. */
  renderPage(pdfUri: string, pageIndex: number, targetWidth: number): Promise<RenderedPage>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('FolioPdf');
