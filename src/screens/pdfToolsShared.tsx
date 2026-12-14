import React, { useState } from 'react';
import { StyleSheet } from 'react-native';
import { useCloud } from '../app/CloudProvider';
import type { ToolProgress } from '../app/usePdfTools';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { ProgressOverlay } from '../components/ProgressOverlay';
import { useSnackbar } from '../components/Snackbar';
import type { LibraryDoc } from '../domain/library';
import { IMAGE_PAGES_NOTICE, toolEligibility } from '../domain/pdfTools';
import { describeNativeError } from '../services/imaging';
import { space } from '../theme';

/** Progress + cancel for a running tool job. */
export function ToolProgressOverlay({
  progress,
  onCancel,
}: {
  progress: ToolProgress | null;
  onCancel: () => void;
}) {
  return (
    <ProgressOverlay
      visible={!!progress}
      title={progress?.title ?? ''}
      detail={
        progress && progress.total > 0
          ? `Page ${Math.min(progress.done + 1, progress.total)} of ${progress.total}`
          : undefined
      }
      progress={progress && progress.total > 0 ? progress.done / progress.total : undefined}
      onCancel={onCancel}
    />
  );
}

/** The one-line notice every tool screen shows (pages are re-rendered as images). */
export function ImagePagesNotice() {
  return <Banner tone="info" message={IMAGE_PAGES_NOTICE} />;
}

/**
 * Shown instead of a tool when the document can't be used: not found, not a PDF, or only in the
 * cloud (offers the existing download).
 */
export function NotEligible({ doc }: { doc: LibraryDoc | undefined }) {
  const cloud = useCloud();
  const snackbar = useSnackbar();
  const [progress, setProgress] = useState<number | null>(null);
  if (!doc) {
    return (
      <EmptyState
        icon="file"
        title="Document not found"
        message="It may have been deleted on this or another device."
      />
    );
  }
  const e = toolEligibility(doc);
  if (e === 'cloudOnly') {
    return (
      <EmptyState
        icon="download"
        title="Download it first"
        message="PDF tools work on this phone, offline. Download the document to use them."
      >
        <Button
          label={
            progress == null
              ? 'Download to this phone'
              : `Downloading ${Math.round(progress * 100)}%`
          }
          icon="download"
          disabled={progress != null || !cloud.connection}
          onPress={async () => {
            setProgress(0);
            try {
              await cloud.download(doc, setProgress);
              snackbar.show({ message: 'Downloaded — available offline' });
            } catch (err) {
              snackbar.show({ message: describeNativeError(err, 'The download didn’t finish.') });
            } finally {
              setProgress(null);
            }
          }}
          style={styles.stretch}
        />
      </EmptyState>
    );
  }
  return (
    <EmptyState
      icon="file"
      title={e === 'notPdf' ? 'Not a PDF' : 'No pages'}
      message={
        e === 'notPdf'
          ? 'PDF tools work with PDF documents only.'
          : 'This PDF has no pages to work with.'
      }
    />
  );
}

export const toolStyles = StyleSheet.create({
  flex: { flex: 1 },
  footerRow: { flexDirection: 'row', gap: space.md },
  section: { gap: space.md, paddingTop: space.lg },
});

const styles = StyleSheet.create({
  stretch: { alignSelf: 'stretch' },
});
