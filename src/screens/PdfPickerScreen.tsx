import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useCloud } from '../app/CloudProvider';
import { useLibrary } from '../app/LibraryProvider';
import { Button } from '../components/Button';
import { docMeta, useDocThumbnail } from '../components/DocumentTile';
import { EmptyState } from '../components/EmptyState';
import { Header } from '../components/Header';
import { Icon } from '../components/Icon';
import { Screen } from '../components/Screen';
import { useSnackbar } from '../components/Snackbar';
import { Text } from '../components/Text';
import type { LibraryDoc } from '../domain/library';
import {
  pickerDocs,
  SINGLE_DOC_TOOL_TITLE,
  singleDocToolRoute,
  toolEligibility,
} from '../domain/pdfTools';
import type { ScreenProps } from '../navigation/types';
import { describeNativeError } from '../services/imaging';
import { fonts, paper, radius, space } from '../theme';

/**
 * Choose a library PDF for a single-document tool (Tools tab), then continue to that tool.
 * Favourites are listed first; cloud-only PDFs can be downloaded here before use.
 */
export function PdfPickerScreen({ navigation, route }: ScreenProps<'PdfPicker'>) {
  const { tool } = route.params;
  const library = useLibrary();
  const cloud = useCloud();
  const snackbar = useSnackbar();
  const [query, setQuery] = useState('');
  const [downloading, setDownloading] = useState<Record<string, number>>({});

  const all = useMemo(() => pickerDocs(library.docs, ''), [library.docs]);
  const shown = useMemo(() => pickerDocs(library.docs, query), [library.docs, query]);

  const open = (id: string) => {
    const r = singleDocToolRoute(tool, id);
    if (r.name === 'PdfPages') {
      navigation.replace('PdfPages', r.params);
    } else if (r.name === 'PdfCompress') {
      navigation.replace('PdfCompress', r.params);
    } else if (r.name === 'PdfSign') {
      navigation.replace('PdfSign', r.params);
    } else {
      navigation.replace('PdfViewer', r.params);
    }
  };

  const download = async (doc: LibraryDoc) => {
    if (downloading[doc.id] != null) {
      return;
    }
    setDownloading(m => ({ ...m, [doc.id]: 0 }));
    try {
      await cloud.download(doc, p => setDownloading(m => ({ ...m, [doc.id]: p })));
      snackbar.show({ message: `Downloaded “${doc.title}” — available offline` });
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

  return (
    <Screen
      header={
        <Header
          title={SINGLE_DOC_TOOL_TITLE[tool]}
          subtitle="Choose a PDF"
          onBack={() => navigation.goBack()}
          divider
        />
      }
    >
      {all.length === 0 ? (
        <View style={styles.empty}>
          <EmptyState
            icon="file"
            title="No PDFs yet"
            message="PDF tools work on documents in your library. Scan a document to create your first PDF."
          >
            <Button
              label="Scan document"
              icon="scan"
              onPress={() => navigation.navigate('Camera')}
              style={styles.stretch}
            />
          </EmptyState>
        </View>
      ) : (
        <FlatList
          data={shown}
          keyExtractor={d => d.id}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.list}
          ListHeaderComponent={
            <View style={styles.search}>
              <Icon name="search" size={18} color={paper.textSecondary} />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Search titles"
                placeholderTextColor={paper.textSecondary}
                accessibilityLabel="Search PDF titles"
                returnKeyType="search"
                maxFontSizeMultiplier={1.4}
                cursorColor={paper.accent}
                style={styles.searchInput}
              />
            </View>
          }
          ListEmptyComponent={
            <EmptyState
              icon="search"
              title="No matches"
              message={`No PDF titles contain “${query.trim()}”.`}
            />
          }
          renderItem={({ item }) => (
            <PickerRow
              doc={item}
              progress={downloading[item.id]}
              canDownload={!!cloud.connection}
              onPress={() =>
                toolEligibility(item) === 'cloudOnly' ? download(item) : open(item.id)
              }
            />
          )}
        />
      )}
    </Screen>
  );
}

function PickerRow({
  doc,
  progress,
  canDownload,
  onPress,
}: {
  doc: LibraryDoc;
  progress: number | undefined;
  canDownload: boolean;
  onPress: () => void;
}) {
  const { source } = useDocThumbnail(doc, 40);
  const cloudOnly = toolEligibility(doc) === 'cloudOnly';
  const busy = progress != null;
  const disabled = cloudOnly && (!canDownload || busy);
  const status = cloudOnly
    ? busy
      ? `Downloading ${Math.round(progress * 100)}%`
      : 'Download first'
    : null;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={`${doc.title}, ${docMeta(doc)}${doc.favorite ? ', favourite' : ''}${
        status ? `, ${status}` : ''
      }`}
      accessibilityHint={cloudOnly ? 'Downloads the document to this phone' : undefined}
      accessibilityState={{ disabled, busy }}
      android_ripple={{ color: paper.ripple }}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={styles.thumb}>
        {source ? (
          <Image source={source} style={styles.thumbImg} resizeMode="contain" />
        ) : (
          <Icon name="file" size={20} color={paper.textSecondary} />
        )}
      </View>
      <View style={styles.flex}>
        <View style={styles.titleRow}>
          {doc.favorite ? (
            <Icon name="star" size={14} color={paper.star} fill={paper.star} strokeWidth={2} />
          ) : null}
          <Text variant="label" numberOfLines={2} style={styles.flex}>
            {doc.title}
          </Text>
        </View>
        <Text variant="caption" color={paper.textSecondary} tabular numberOfLines={1}>
          {docMeta(doc)}
        </Text>
        {status ? (
          <Text variant="caption" color={paper.accentText}>
            {status}
          </Text>
        ) : null}
      </View>
      <View style={styles.trail}>
        {busy ? (
          <ActivityIndicator color={paper.accent} />
        ) : (
          <Icon
            name={cloudOnly ? 'download' : 'chevronRight'}
            size={20}
            color={cloudOnly ? paper.accentText : paper.textTertiary}
          />
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  empty: { flex: 1, justifyContent: 'center' },
  stretch: { alignSelf: 'stretch' },
  list: { paddingVertical: space.lg, gap: space.sm },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 44,
    paddingHorizontal: space.md,
    marginBottom: space.sm,
    borderRadius: radius.md,
    backgroundColor: paper.surface,
    borderWidth: 1,
    borderColor: paper.borderStrong,
  },
  searchInput: { flex: 1, fontFamily: fonts.regular, fontSize: 15, color: paper.textPrimary },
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
    overflow: 'hidden',
  },
  pressed: { backgroundColor: paper.surfaceSunken },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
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
  trail: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
