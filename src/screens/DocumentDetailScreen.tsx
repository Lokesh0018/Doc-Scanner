import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  PixelRatio,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useCloud } from '../app/CloudProvider';
import { useLibrary } from '../app/LibraryProvider';
import { Banner } from '../components/Banner';
import { BottomSheet } from '../components/BottomSheet';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { docMeta, formatDate, SyncBadge, useDocThumbnail } from '../components/DocumentTile';
import { EmptyState } from '../components/EmptyState';
import { Header } from '../components/Header';
import { IconButton } from '../components/IconButton';
import { PdfToolsSheet, type PdfTool } from '../components/PdfToolsSheet';
import { Screen } from '../components/Screen';
import { useSnackbar } from '../components/Snackbar';
import { Text } from '../components/Text';
import { TextField } from '../components/TextField';
import { validateFileName } from '../domain/session';
import type { ScreenProps } from '../navigation/types';
import { describeNativeError } from '../services/imaging';
import { renderPdfPage } from '../services/pdf';
import { openFile, saveDocument, shareFile } from '../services/platform';
import { elevation, layout, paper, space } from '../theme';

export function DocumentDetailScreen({ navigation, route }: ScreenProps<'DocumentDetail'>) {
  const library = useLibrary();
  const cloud = useCloud();
  const doc = library.get(route.params.id);
  const snackbar = useSnackbar();
  const { width } = useWindowDimensions();
  const pageWidth = Math.min(width, layout.maxContentWidth + 2 * layout.gutter) - 2 * layout.gutter;
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState<'share' | 'open' | 'save' | 'download' | null>(null);
  const [progress, setProgress] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);

  if (!doc) {
    return (
      <Screen header={<Header onBack={() => navigation.goBack()} />}>
        <EmptyState
          icon="file"
          title="Document not found"
          message="It may have been deleted on this or another device."
        />
      </Screen>
    );
  }

  const run = async (kind: NonNullable<typeof busy>, fn: () => Promise<void>) => {
    setBusy(kind);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      snackbar.show({
        message: describeNativeError(e, (e as Error)?.message || 'That didn’t work. Try again.'),
      });
    } finally {
      setBusy(null);
    }
  };

  const viewable = doc.kind === 'pdf' && !!doc.fileUri;
  const view = (page = 0) => navigation.navigate('PdfViewer', { id: doc.id, page });
  const openTool = (t: PdfTool) => {
    if (t === 'merge') {
      navigation.navigate('PdfMerge', { ids: [doc.id] });
    } else if (t === 'compress') {
      navigation.navigate('PdfCompress', { id: doc.id });
    } else if (t === 'sign') {
      navigation.navigate('PdfSign', { id: doc.id });
    } else {
      navigation.navigate('PdfPages', { id: doc.id, mode: t });
    }
  };

  const fileName = `${doc.title}.${
    doc.kind === 'pdf' ? 'pdf' : doc.mimeType.split('/')[1]?.replace('jpeg', 'jpg')
  }`;
  const local = doc.fileUri;
  const check = renaming == null ? null : validateFileName(renaming);
  const where = doc.fileUri
    ? doc.remoteId
      ? 'On this phone and in your workspace'
      : 'On this phone only'
    : 'In your workspace — not downloaded';

  return (
    <Screen
      header={
        <Header
          title={doc.title}
          subtitle={docMeta(doc)}
          onBack={() => navigation.goBack()}
          divider
          actions={
            <>
              <IconButton
                icon="star"
                label={doc.favorite ? 'Remove from favourites' : 'Add to favourites'}
                selected={!!doc.favorite}
                color={doc.favorite ? paper.star : undefined}
                iconFill={doc.favorite ? paper.star : undefined}
                onPress={() => {
                  const next = !doc.favorite;
                  cloud.setFavorite(doc, next);
                  snackbar.show({
                    message: next ? 'Added to favourites' : 'Removed from favourites',
                  });
                }}
                testID="detail-favorite"
              />
              <IconButton icon="edit" label="Rename" onPress={() => setRenaming(doc.title)} />
              {doc.kind === 'pdf' ? (
                <IconButton
                  icon="tools"
                  label="PDF tools"
                  onPress={() => setToolsOpen(true)}
                  testID="detail-tools"
                />
              ) : null}
            </>
          }
        />
      }
      footer={
        <View style={styles.footer}>
          {viewable ? (
            <View style={styles.row}>
              <Button
                label="View"
                icon="eye"
                size="lg"
                onPress={() => view(0)}
                style={styles.flex}
                testID="detail-view"
              />
              {doc.pageCount > 0 ? (
                <Button
                  label="Sign"
                  icon="signature"
                  variant="secondary"
                  size="lg"
                  onPress={() => openTool('sign')}
                  testID="detail-sign"
                />
              ) : null}
            </View>
          ) : null}
          {local ? (
            <View style={styles.row}>
              <Button
                label="Share"
                icon="share"
                variant="secondary"
                loading={busy === 'share'}
                onPress={() => run('share', () => shareFile(local, fileName, doc.mimeType))}
                style={styles.flex}
              />
              <Button
                label="Open in…"
                icon="open"
                variant="secondary"
                accessibilityHint="Opens it in another app"
                loading={busy === 'open'}
                onPress={() =>
                  run('open', async () => {
                    if (!(await openFile(local, doc.mimeType))) {
                      setNotice(
                        'No app on this phone can open this file. You can share it instead.',
                      );
                    }
                  })
                }
                style={styles.flex}
              />
            </View>
          ) : (
            <Button
              label={
                busy === 'download'
                  ? `Downloading ${Math.round(progress * 100)}%`
                  : 'Download to this phone'
              }
              icon="download"
              size="lg"
              loading={busy === 'download' && progress === 0}
              disabled={busy === 'download' || !cloud.connection}
              onPress={() =>
                run('download', async () => {
                  setProgress(0);
                  await cloud.download(doc, setProgress);
                  snackbar.show({ message: 'Downloaded — available offline' });
                })
              }
            />
          )}
          <View style={styles.row}>
            {local ? (
              <Button
                label="Save copy to folder…"
                icon="download"
                variant="ghost"
                size="sm"
                loading={busy === 'save'}
                onPress={() =>
                  run('save', async () => {
                    const r = await saveDocument(local, doc.title);
                    if (r.status === 'saved') {
                      snackbar.show({ message: `Saved as ${r.displayName}` });
                    }
                  })
                }
              />
            ) : null}
            <View style={styles.flex} />
            <Button
              label="Delete"
              icon="trash"
              variant="ghost"
              size="sm"
              onPress={() => setConfirmDelete(true)}
            />
          </View>
        </View>
      }
    >
      <FlatList
        data={
          local && doc.kind === 'pdf'
            ? Array.from({ length: doc.pageCount || 1 }, (_, i) => i)
            : [0]
        }
        keyExtractor={i => `${local ?? doc.remoteId}#${i}`}
        initialNumToRender={2}
        windowSize={5}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <View style={styles.meta}>
            <View style={styles.metaRow}>
              <SyncBadge state={doc.sync} />
              <Text variant="caption" color={paper.textSecondary} tabular>
                {where} · added {formatDate(doc.createdAt)}
              </Text>
            </View>
            {doc.sync === 'error' && doc.syncError ? (
              <Banner
                tone="danger"
                title="Not synced yet"
                message={`${doc.syncError}. It will retry automatically.`}
                actionLabel="Retry now"
                onAction={() => cloud.syncNow()}
              />
            ) : null}
            {notice ? <Banner tone="warning" message={notice} /> : null}
          </View>
        }
        renderItem={({ item }) =>
          local && doc.kind === 'pdf' ? (
            <Pressable
              onPress={() => view(item)}
              accessibilityRole="button"
              accessibilityLabel={`Page ${item + 1}. Open in viewer`}
            >
              <PdfPage uri={local} index={item} width={pageWidth} />
            </Pressable>
          ) : (
            <Preview doc={doc} width={pageWidth} />
          )
        }
      />

      <BottomSheet visible={renaming != null} onClose={() => setRenaming(null)} title="Rename">
        <View style={styles.sheet}>
          <TextField
            label="Name"
            value={renaming ?? ''}
            onChangeText={setRenaming}
            autoFocus
            error={check && !check.ok ? check.reason : undefined}
          />
          <Button
            label="Save name"
            disabled={!check?.ok}
            onPress={() => {
              if (check?.ok) {
                library.rename(doc.id, check.value);
                cloud.queueRename(doc, check.value);
                setRenaming(null);
              }
            }}
          />
        </View>
      </BottomSheet>

      <PdfToolsSheet
        visible={toolsOpen}
        doc={doc}
        onClose={() => setToolsOpen(false)}
        onPick={openTool}
      />

      <Dialog
        visible={confirmDelete}
        title="Delete this document?"
        message={
          doc.remoteId && cloud.connection
            ? 'It will be removed from this phone and from your workspace on all devices. You can restore it from Recently deleted in the web app.'
            : 'It will be removed from My Doc Scanner. Copies you saved to folders or shared are not affected.'
        }
        confirmLabel="Delete"
        destructive
        onCancel={() => setConfirmDelete(false)}
        onConfirm={async () => {
          setConfirmDelete(false);
          cloud.queueDelete(doc);
          await library.remove(doc.id);
          navigation.goBack();
          snackbar.show({ message: 'Document deleted' });
        }}
      />
    </Screen>
  );
}

/** Image documents, or the first-page thumbnail of a cloud-only PDF. */
function Preview({
  doc,
  width,
}: {
  doc: ReturnType<typeof useLibrary>['docs'][number];
  width: number;
}) {
  const { source } = useDocThumbnail(doc, width);
  const [ratio, setRatio] = useState(210 / 297);
  return (
    <View
      style={[styles.page, { width, aspectRatio: ratio }]}
      accessible
      accessibilityLabel={`Preview of ${doc.title}`}
    >
      {source ? (
        <Image
          source={source}
          style={StyleSheet.absoluteFill}
          resizeMode="contain"
          onLoad={e => {
            const { width: w, height: h } = e.nativeEvent.source;
            if (w && h) {
              setRatio(w / h);
            }
          }}
        />
      ) : (
        <Text variant="caption" color={paper.textSecondary}>
          No preview available
        </Text>
      )}
    </View>
  );
}

function PdfPage({ uri, index, width }: { uri: string; index: number; width: number }) {
  const [page, setPage] = useState<{ uri: string; width: number; height: number } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    renderPdfPage(uri, index, Math.round(PixelRatio.getPixelSizeForLayoutSize(width)))
      .then(p => alive && setPage(p))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [uri, index, width]);
  return (
    <View
      style={[styles.page, { width, aspectRatio: page ? page.width / page.height : 210 / 297 }]}
      accessible
      accessibilityLabel={`Page ${index + 1}`}
    >
      {page ? (
        <Image source={{ uri: page.uri }} style={StyleSheet.absoluteFill} resizeMode="contain" />
      ) : failed ? (
        <Text variant="caption" color={paper.danger}>
          Page {index + 1} couldn’t be displayed
        </Text>
      ) : (
        <ActivityIndicator color={paper.textSecondary} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  footer: { gap: space.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  list: { paddingVertical: space.lg, gap: space.lg },
  meta: { gap: space.md },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  page: {
    backgroundColor: paper.surface,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 2,
    ...elevation.e1,
  },
  sheet: { paddingHorizontal: layout.gutter, gap: space.lg, paddingBottom: space.sm },
});
