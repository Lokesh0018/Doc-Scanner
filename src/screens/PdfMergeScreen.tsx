import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from 'react-native';
import { useCloud } from '../app/CloudProvider';
import { useLibrary } from '../app/LibraryProvider';
import { usePdfTools } from '../app/usePdfTools';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { docMeta, useDocThumbnail } from '../components/DocumentTile';
import { Header } from '../components/Header';
import { Icon } from '../components/Icon';
import { IconButton } from '../components/IconButton';
import { Screen } from '../components/Screen';
import { useSnackbar } from '../components/Snackbar';
import { Text } from '../components/Text';
import { TextField } from '../components/TextField';
import type { LibraryDoc } from '../domain/library';
import {
  EDIT_OPTIONS,
  mergeCandidates,
  mergeSources,
  mergeTitle,
  moveItem,
  toolEligibility,
} from '../domain/pdfTools';
import { validateFileName } from '../domain/session';
import type { ScreenProps } from '../navigation/types';
import { describeNativeError } from '../services/imaging';
import { paper, radius, space } from '../theme';
import { pageCountLabel } from '../utils/format';
import { ImagePagesNotice, ToolProgressOverlay, toolStyles } from './pdfToolsShared';

/** Merge: pick 2+ library PDFs, put them in order, save as one new document. */
export function PdfMergeScreen({ navigation, route }: ScreenProps<'PdfMerge'>) {
  const library = useLibrary();
  const cloud = useCloud();
  const snackbar = useSnackbar();
  const tools = usePdfTools();
  const [order, setOrder] = useState<string[]>(() =>
    (route.params?.ids ?? []).filter(id => library.get(id)?.kind === 'pdf'),
  );
  const [name, setName] = useState<string | null>(null); // null = follow the suggested title
  const [downloading, setDownloading] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);

  const candidates = useMemo(() => mergeCandidates(library.docs), [library.docs]);
  const picked = order
    .map(id => library.get(id))
    .filter((d): d is LibraryDoc => !!d && d.kind === 'pdf');
  const others = candidates.filter(d => !order.includes(d.id));
  const suggested = mergeTitle(picked.map(d => d.title));
  const check = validateFileName(name ?? suggested);
  const allLocal = picked.every(d => toolEligibility(d) === 'ok');
  const totalPages = picked.reduce((n, d) => n + d.pageCount, 0);
  const canMerge = picked.length >= 2 && allLocal && check.ok;

  const download = async (doc: LibraryDoc) => {
    setDownloading(m => ({ ...m, [doc.id]: 0 }));
    try {
      await cloud.download(doc, p => setDownloading(m => ({ ...m, [doc.id]: p })));
    } catch (e) {
      snackbar.show({ message: describeNativeError(e, 'The download didn’t finish.') });
    } finally {
      setDownloading(m => {
        const next = { ...m };
        delete next[doc.id];
        return next;
      });
    }
  };

  const merge = async () => {
    if (!canMerge || !check.ok) {
      return;
    }
    setError(null);
    try {
      const sources = mergeSources(picked.map(d => ({ uri: d.fileUri!, pageCount: d.pageCount })));
      const out = await tools.run('Merging PDFs…', [sources], EDIT_OPTIONS);
      if (!out) {
        return; // cancelled: nothing saved
      }
      const id = await tools.saveNew(out[0]!, check.value);
      navigation.replace('DocumentDetail', { id });
      snackbar.show({ message: `Merged ${picked.length} PDFs into “${check.value}”` });
    } catch (e) {
      setError(describeNativeError(e, 'The PDFs couldn’t be merged.'));
    }
  };

  return (
    <Screen
      scroll
      header={
        <Header
          title="Merge PDFs"
          subtitle={
            picked.length ? `${picked.length} selected · ${pageCountLabel(totalPages)}` : undefined
          }
          onBack={() => navigation.goBack()}
          divider
        />
      }
      footer={
        <Button
          label={picked.length >= 2 ? `Merge ${picked.length} PDFs` : 'Choose at least 2 PDFs'}
          icon="merge"
          size="lg"
          disabled={!canMerge}
          onPress={merge}
          testID="merge-run"
        />
      }
    >
      <View style={toolStyles.section}>
        <ImagePagesNotice />
        {error ? <Banner tone="danger" message={error} /> : null}
        {picked.length ? (
          <TextField
            label="New document name"
            value={name ?? suggested}
            onChangeText={setName}
            error={!check.ok ? check.reason : undefined}
          />
        ) : null}
        <Text variant="overline" color={paper.textSecondary}>
          Merge order
        </Text>
        {picked.length === 0 ? (
          <Text variant="callout" color={paper.textSecondary}>
            Tap documents below to add them. They are merged in this order.
          </Text>
        ) : (
          picked.map((d, i) => (
            <Row key={d.id} doc={d} position={i + 1}>
              {toolEligibility(d) === 'cloudOnly' ? (
                <DownloadButton doc={d} progress={downloading[d.id]} onPress={() => download(d)} />
              ) : null}
              <IconButton
                icon="arrowUp"
                label={`Move ${d.title} earlier`}
                disabled={i === 0}
                onPress={() => setOrder(o => moveItem(o, i, i - 1))}
              />
              <IconButton
                icon="arrowDown"
                label={`Move ${d.title} later`}
                disabled={i === picked.length - 1}
                onPress={() => setOrder(o => moveItem(o, i, i + 1))}
              />
              <IconButton
                icon="close"
                label={`Remove ${d.title} from the merge`}
                onPress={() => setOrder(o => o.filter(x => x !== d.id))}
              />
            </Row>
          ))
        )}
        {!allLocal ? (
          <Banner
            tone="warning"
            message="Download the documents marked “In cloud” to merge them."
          />
        ) : null}

        <Text variant="overline" color={paper.textSecondary} style={styles.gapTop}>
          Add documents
        </Text>
        {others.length === 0 ? (
          <Text variant="callout" color={paper.textSecondary}>
            {candidates.length === 0 ? 'No PDFs in your library yet.' : 'All PDFs are added.'}
          </Text>
        ) : (
          others.map(d => (
            <Pressable
              key={d.id}
              onPress={() => setOrder(o => [...o, d.id])}
              accessibilityRole="button"
              accessibilityLabel={`Add ${d.title}, ${docMeta(d)}`}
              android_ripple={{ color: paper.ripple }}
            >
              <Row doc={d}>
                {toolEligibility(d) === 'cloudOnly' ? (
                  <Text variant="caption" color={paper.textSecondary}>
                    In cloud
                  </Text>
                ) : null}
                <View style={styles.addIcon}>
                  <Icon name="plus" color={paper.accentText} />
                </View>
              </Row>
            </Pressable>
          ))
        )}
      </View>
      <ToolProgressOverlay progress={tools.progress} onCancel={tools.cancel} />
    </Screen>
  );
}

function Row({
  doc,
  position,
  children,
}: {
  doc: LibraryDoc;
  position?: number;
  children?: React.ReactNode;
}) {
  const { source } = useDocThumbnail(doc, 40);
  return (
    <View style={styles.row}>
      {position != null ? (
        <Text variant="label" color={paper.textSecondary} tabular style={styles.pos}>
          {position}
        </Text>
      ) : null}
      <View style={styles.thumb}>
        {source ? (
          <Image source={source} style={styles.thumbImg} resizeMode="contain" />
        ) : (
          <Icon name="file" size={20} color={paper.textSecondary} />
        )}
      </View>
      <View style={toolStyles.flex}>
        <Text variant="label" numberOfLines={2}>
          {doc.title}
        </Text>
        <Text variant="caption" color={paper.textSecondary} tabular numberOfLines={1}>
          {docMeta(doc)}
        </Text>
      </View>
      {children}
    </View>
  );
}

function DownloadButton({
  doc,
  progress,
  onPress,
}: {
  doc: LibraryDoc;
  progress: number | undefined;
  onPress: () => void;
}) {
  return progress != null ? (
    <View style={styles.dl} accessible accessibilityLabel={`Downloading ${doc.title}`}>
      <ActivityIndicator color={paper.accent} />
    </View>
  ) : (
    <IconButton icon="download" label={`Download ${doc.title}`} onPress={onPress} />
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 64,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    backgroundColor: paper.surface,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: paper.border,
  },
  pos: { minWidth: 16, textAlign: 'center' },
  thumb: {
    width: 40,
    height: 52,
    borderRadius: radius.sm,
    backgroundColor: paper.surfaceSunken,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  thumbImg: { width: '100%', height: '100%' },
  addIcon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  dl: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  gapTop: { marginTop: space.md },
});
