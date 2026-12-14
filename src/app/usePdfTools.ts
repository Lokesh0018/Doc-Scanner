import { useCallback, useRef, useState } from 'react';
import type { LibraryDoc } from '../domain/library';
import type { ToolOptions, ToolSource } from '../domain/pdfTools';
import {
  deleteStagedFile,
  PdfCancelledError,
  startEdit,
  type ComposedPdf,
  type ComposeJob,
} from '../services/pdf';
import { addToLibrary } from '../services/platform';
import { newId } from '../utils/format';
import { useCloud } from './CloudProvider';
import { useLibrary } from './LibraryProvider';

export type ToolProgress = { title: string; done: number; total: number };

/**
 * Runs PDF tool jobs (native `editPdf`) with progress and cancel, and saves results into the
 * library. Results are staged in cache until saved; anything not saved is deleted, so a cancel or
 * failure never leaves half-written files in the library.
 */
export function usePdfTools() {
  const library = useLibrary();
  const cloud = useCloud();
  const [progress, setProgress] = useState<ToolProgress | null>(null);
  const jobRef = useRef<ComposeJob | null>(null);
  const cancelledRef = useRef(false);

  /**
   * Runs one native job per entry of `jobs` (split = many, others = one). Resolves with the staged
   * PDFs, or null when cancelled (all staged output deleted).
   */
  const run = useCallback(async (title: string, jobs: ToolSource[][], options: ToolOptions) => {
    cancelledRef.current = false;
    const total = jobs.reduce((n, j) => n + j.reduce((m, s) => m + s.pages.length, 0), 0);
    const results: ComposedPdf[] = [];
    let before = 0;
    setProgress({ title, done: 0, total });
    try {
      for (const sources of jobs) {
        if (cancelledRef.current) {
          throw new PdfCancelledError();
        }
        const job = startEdit(sources, options);
        jobRef.current = job;
        const base = before;
        const unsubscribe = job.onProgress(p => setProgress({ title, done: base + p.done, total }));
        try {
          results.push(await job.promise);
        } finally {
          unsubscribe();
        }
        before += sources.reduce((m, s) => m + s.pages.length, 0);
      }
      if (cancelledRef.current) {
        throw new PdfCancelledError();
      }
      return results;
    } catch (e) {
      results.forEach(r => deleteStagedFile(r.uri));
      if (e instanceof PdfCancelledError || cancelledRef.current) {
        return null;
      }
      throw e;
    } finally {
      jobRef.current = null;
      setProgress(null);
    }
  }, []);

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    jobRef.current?.cancel();
  }, []);

  /** Adds a staged PDF as a new library document (uploads when signed in). Returns its id. */
  const saveNew = useCallback(
    async (pdf: ComposedPdf, title: string): Promise<string> => {
      try {
        const fileUri = await addToLibrary(pdf.uri);
        const now = Date.now();
        const id = newId();
        library.add({
          id,
          title,
          kind: 'pdf',
          mimeType: 'application/pdf',
          fileUri,
          pageCount: pdf.pageCount,
          byteSize: pdf.byteSize,
          createdAt: now,
          updatedAt: now,
          sync: 'local',
        });
        cloud.queueUpload(id);
        return id;
      } finally {
        deleteStagedFile(pdf.uri);
      }
    },
    [library, cloud],
  );

  /**
   * Replaces the document's content with a staged PDF ("Save as new version"). The new file is
   * saved in the library first; the old one is deleted only after the index points at the new
   * one. When the document is in the cloud it uploads as a new version of the same document.
   */
  const replace = useCallback(
    async (doc: LibraryDoc, pdf: ComposedPdf): Promise<void> => {
      try {
        const fileUri = await addToLibrary(pdf.uri);
        const inCloud = !!doc.remoteId && !!cloud.connection;
        library.replaceFile(doc.id, {
          fileUri,
          byteSize: pdf.byteSize,
          pageCount: pdf.pageCount,
          sync: inCloud ? 'pending' : 'local',
        });
        if (inCloud) {
          cloud.queueNewVersion(doc.id, doc.title);
        } else {
          cloud.queueUpload(doc.id);
        }
      } finally {
        deleteStagedFile(pdf.uri);
      }
    },
    [library, cloud],
  );

  /** Deletes staged results the person chose not to keep. */
  const discard = useCallback((pdfs: ComposedPdf[]) => {
    pdfs.forEach(p => deleteStagedFile(p.uri));
  }, []);

  return { progress, run, cancel, saveNew, replace, discard };
}
