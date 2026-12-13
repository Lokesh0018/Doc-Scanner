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

export interface Spec extends TurboModule {
  /**
   * Builds a PDF from image URIs in order. Streams one page at a time (bounded memory).
   * Emits `FolioPdfProgress` device events `{jobId, done, total}`; `cancelCompose(jobId)` stops it
   * (rejects with E_CANCELLED and deletes the partial file).
   */
  compose(imageUris: string[], options: ComposeOptions, jobId: string): Promise<ComposeResult>;
  cancelCompose(jobId: string): void;
  /** Deletes an app-managed file (no-op for anything outside app storage). */
  deleteFile(uri: string): Promise<void>;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
  getPageCount(pdfUri: string): Promise<number>;
  /** Renders one page of a PDF to a PNG in cache using the platform PdfRenderer. */
  renderPage(pdfUri: string, pageIndex: number, targetWidth: number): Promise<RenderedPage>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('FolioPdf');
