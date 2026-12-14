import React, { useState } from 'react';
import { FlatList, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useCloud } from '../app/CloudProvider';
import { useLibrary } from '../app/LibraryProvider';
import { usePdfTools } from '../app/usePdfTools';
import { Banner } from '../components/Banner';
import { BottomSheet, SheetAction } from '../components/BottomSheet';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { Header } from '../components/Header';
import { IconButton } from '../components/IconButton';
import { CheckMark, PdfPageThumb } from '../components/PdfPageThumb';
import { ReorderableGrid } from '../components/ReorderableGrid';
import { Screen } from '../components/Screen';
import { SegmentedControl } from '../components/SegmentedControl';
import { useSnackbar } from '../components/Snackbar';
import { Text } from '../components/Text';
import { TextField } from '../components/TextField';
import type { LibraryDoc } from '../domain/library';
import {
  allPages,
  canSaveNewVersion,
  EDIT_OPTIONS,
  editedTitle,
  editSources,
  extractSources,
  extractTitle,
  formatPageRanges,
  initialEditPages,
  isUnchanged,
  moveItem,
  parsePageRanges,
  removePage,
  rotatePage,
  splitJobs,
  splitTitle,
  togglePage,
  toolEligibility,
  type EditablePage,
} from '../domain/pdfTools';
import type { ScreenProps } from '../navigation/types';
import { describeNativeError } from '../services/imaging';
import { layout, paper, space } from '../theme';
import { pageCountLabel } from '../utils/format';
import { ImagePagesNotice, NotEligible, ToolProgressOverlay } from './pdfToolsShared';

/** Page tools for one PDF: extract / split (mode 'extract') or rotate, reorder, delete ('edit'). */
export function PdfPagesScreen({ navigation, route }: ScreenProps<'PdfPages'>) {
  const library = useLibrary();
  const doc = library.get(route.params.id);
  const extract = route.params.mode === 'extract';
  const title = extract ? 'Extract pages' : 'Edit pages';
  if (!doc || toolEligibility(doc) !== 'ok') {
    return (
      <Screen header={<Header title={title} onBack={() => navigation.goBack()} />}>
        <NotEligible doc={doc} />
      </Screen>
    );
  }
  return extract ? (
    <ExtractPages doc={doc} navigation={navigation} />
  ) : (
    <EditPages doc={doc} navigation={navigation} />
  );
}

type Nav = ScreenProps<'PdfPages'>['navigation'];

function useGrid() {
  const { width } = useWindowDimensions();
  const cols = width >= 600 ? 4 : 3;
  const gridWidth = Math.min(width, layout.maxContentWidth + 2 * layout.gutter) - 2 * layout.gutter;
  const tile = (gridWidth - (cols - 1) * space.md) / cols;
  return { cols, tile };
}

// ---------- extract / split ----------

function ExtractPages({ doc, navigation }: { doc: LibraryDoc; navigation: Nav }) {
  const uri = doc.fileUri!;
  const count = doc.pageCount;
  const snackbar = useSnackbar();
  const tools = usePdfTools();
  const { cols, tile } = useGrid();
  const [selected, setSelected] = useState<number[]>([]);
  const [range, setRange] = useState('');
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [split, setSplit] = useState<'one' | 'each'>('one');
  const [error, setError] = useState<string | null>(null);
  const all = selected.length === count;

  const applyRange = (text: string) => {
    setRange(text);
    if (!text.trim()) {
      setRangeError(null);
      return;
    }
    const r = parsePageRanges(text, count);
    if (r.ok) {
      setSelected(r.pages);
      setRangeError(null);
    } else {
      setRangeError(r.reason);
    }
  };

  const select = (next: number[]) => {
    setSelected(next);
    setRange(next.length ? formatPageRanges(next) : '');
    setRangeError(null);
  };

  const runExtract = async () => {
    if (!selected.length) {
      return;
    }
    setError(null);
    try {
      if (split === 'each') {
        const out = await tools.run('Splitting pages…', splitJobs(uri, selected), EDIT_OPTIONS);
        if (!out) {
          return;
        }
        for (let i = 0; i < out.length; i++) {
          await tools.saveNew(out[i]!, splitTitle(doc.title, selected[i]!));
        }
        navigation.goBack();
        snackbar.show({ message: `Created ${out.length} documents` });
      } else {
        const out = await tools.run(
          'Extracting pages…',
          [extractSources(uri, selected)],
          EDIT_OPTIONS,
        );
        if (!out) {
          return;
        }
        const name = extractTitle(doc.title, selected);
        const id = await tools.saveNew(out[0]!, name);
        navigation.replace('DocumentDetail', { id });
        snackbar.show({ message: `Saved “${name}”` });
      }
    } catch (e) {
      setError(describeNativeError(e, 'The pages couldn’t be extracted.'));
    }
  };

  const n = selected.length;
  return (
    <Screen
      header={
        <Header
          title="Extract pages"
          subtitle={`${n} of ${pageCountLabel(count)} selected`}
          onBack={() => navigation.goBack()}
          divider
          actions={
            <Button
              label={all ? 'Clear' : 'Select all'}
              variant="ghost"
              size="sm"
              onPress={() => select(all ? [] : allPages(count))}
              style={styles.tap44}
            />
          }
        />
      }
      footer={
        <Button
          label={
            n === 0
              ? 'Select pages'
              : split === 'each'
              ? `Create ${n} ${n === 1 ? 'document' : 'documents'}`
              : `Extract ${pageCountLabel(n)}`
          }
          icon="extract"
          size="lg"
          disabled={n === 0}
          onPress={runExtract}
        />
      }
    >
      <FlatList
        data={allPages(count)}
        keyExtractor={i => String(i)}
        numColumns={cols}
        key={cols}
        columnWrapperStyle={styles.gridRow}
        contentContainerStyle={styles.grid}
        initialNumToRender={12}
        windowSize={5}
        ListHeaderComponent={
          <View style={styles.head}>
            <ImagePagesNotice />
            {error ? <Banner tone="danger" message={error} /> : null}
            <TextField
              label="Pages (optional)"
              value={range}
              onChangeText={applyRange}
              placeholder="e.g. 1-3, 5"
              keyboardType="numbers-and-punctuation"
              error={rangeError ?? undefined}
            />
            <SegmentedControl
              label="Save as"
              options={[
                { value: 'one', label: 'One document' },
                { value: 'each', label: 'One per page' },
              ]}
              value={split}
              onChange={setSplit}
            />
            <Text variant="callout" color={paper.textSecondary}>
              Tap pages to select them.
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          const on = selected.includes(item);
          return (
            <Pressable
              onPress={() => select(togglePage(selected, item))}
              accessibilityRole="checkbox"
              accessibilityLabel={`Page ${item + 1}`}
              accessibilityState={{ checked: on }}
              android_ripple={{ color: paper.ripple }}
            >
              <PdfPageThumb
                uri={uri}
                index={item}
                width={tile}
                number={item + 1}
                selected={on}
                corner={<CheckMark checked={on} />}
              />
            </Pressable>
          );
        }}
      />
      <ToolProgressOverlay progress={tools.progress} onCancel={tools.cancel} />
    </Screen>
  );
}

// ---------- rotate / reorder / delete ----------

function EditPages({ doc, navigation }: { doc: LibraryDoc; navigation: Nav }) {
  const uri = doc.fileUri!;
  const cloud = useCloud();
  const snackbar = useSnackbar();
  const tools = usePdfTools();
  const { cols, tile } = useGrid();
  const [pages, setPages] = useState<EditablePage[]>(() => initialEditPages(doc.pageCount));
  const [active, setActive] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unchanged = isUnchanged(pages, doc.pageCount);
  const replaceable = canSaveNewVersion(doc, cloud.outbox);
  const activeIndex = pages.findIndex(p => p.key === active);
  const activePage = activeIndex >= 0 ? pages[activeIndex]! : null;
  const inCloud = !!doc.remoteId && !!cloud.connection;

  const save = async (mode: 'version' | 'copy') => {
    setError(null);
    try {
      const out = await tools.run('Saving pages…', [editSources(uri, pages)], EDIT_OPTIONS);
      if (!out) {
        return;
      }
      if (mode === 'version') {
        await tools.replace(doc, out[0]!);
        navigation.goBack();
        snackbar.show({
          message: inCloud ? 'Saved — uploading the new version' : 'Saved',
        });
      } else {
        const name = editedTitle(doc.title);
        const id = await tools.saveNew(out[0]!, name);
        navigation.replace('DocumentDetail', { id });
        snackbar.show({ message: `Saved as “${name}”` });
      }
    } catch (e) {
      setError(describeNativeError(e, 'The pages couldn’t be saved.'));
    }
  };

  const remove = (key: string) => {
    const before = pages;
    const i = pages.findIndex(p => p.key === key);
    setActive(null);
    setPages(removePage(pages, key));
    snackbar.show({
      message: `Page ${i + 1} removed`,
      actionLabel: 'Undo',
      onAction: () => setPages(before),
      bottomOffset: 88,
    });
  };

  return (
    <Screen
      header={
        <Header
          title="Edit pages"
          subtitle={pageCountLabel(pages.length)}
          onBack={() => navigation.goBack()}
          divider
          actions={
            <IconButton
              icon="reset"
              label="Undo all changes"
              disabled={unchanged}
              onPress={() => setPages(initialEditPages(doc.pageCount))}
            />
          }
        />
      }
      footer={
        <View style={styles.footerRow}>
          <Button
            label="Save as copy"
            variant="secondary"
            disabled={unchanged}
            onPress={() => save('copy')}
            style={styles.flex}
          />
          <Button
            label="Save"
            disabled={unchanged || !replaceable.ok}
            accessibilityHint="Replaces this document with the edited pages"
            onPress={() => setConfirm(true)}
            style={styles.flex}
          />
        </View>
      }
    >
      <View style={styles.gridHost}>
        <ReorderableGrid
          items={pages}
          keyOf={p => p.key}
          columns={cols}
          cellWidth={tile}
          cellHeight={tile / 0.75}
          gap={space.md}
          contentPadding={0}
          header={
            <View style={styles.head}>
              <ImagePagesNotice />
              {!replaceable.ok ? <Banner tone="warning" message={replaceable.reason} /> : null}
              {error ? <Banner tone="danger" message={error} /> : null}
              <Text variant="callout" color={paper.textSecondary}>
                Tap a page to rotate or delete it. Long-press and drag to reorder.
              </Text>
            </View>
          }
          renderCell={(p, i) => (
            <PdfPageThumb
              uri={uri}
              index={p.index}
              width={tile}
              rotation={p.rotation}
              number={i + 1}
              label={`Page ${i + 1}${p.index !== i ? `, originally page ${p.index + 1}` : ''}${
                p.rotation ? `, rotated ${p.rotation} degrees` : ''
              }`}
            />
          )}
          onPressItem={p => setActive(p.key)}
          onReorder={(from, to) => setPages(ps => moveItem(ps, from, to))}
        />
      </View>

      <BottomSheet
        visible={!!activePage}
        onClose={() => setActive(null)}
        title={`Page ${activeIndex + 1}`}
      >
        <SheetAction
          icon="rotate"
          label="Rotate right"
          onPress={() => setPages(ps => rotatePage(ps, active!, 90))}
        />
        <SheetAction
          icon="reset"
          label="Rotate left"
          onPress={() => setPages(ps => rotatePage(ps, active!, -90))}
        />
        <SheetAction
          icon="arrowUp"
          label="Move earlier"
          disabled={activeIndex <= 0}
          onPress={() => {
            setPages(ps => moveItem(ps, activeIndex, activeIndex - 1));
            setActive(null);
          }}
        />
        <SheetAction
          icon="arrowDown"
          label="Move later"
          disabled={activeIndex >= pages.length - 1}
          onPress={() => {
            setPages(ps => moveItem(ps, activeIndex, activeIndex + 1));
            setActive(null);
          }}
        />
        <SheetAction
          icon="trash"
          label={pages.length <= 1 ? 'Delete page (a PDF needs one page)' : 'Delete page'}
          destructive
          disabled={pages.length <= 1}
          onPress={() => remove(active!)}
        />
      </BottomSheet>

      <Dialog
        visible={confirm}
        title="Save changes to this document?"
        message={
          inCloud
            ? 'The edited pages become the new version and sync to your other devices. Earlier versions stay in your workspace history.'
            : 'The PDF on this phone is replaced by the edited pages. To keep the original, use Save as copy.'
        }
        confirmLabel="Save"
        onCancel={() => setConfirm(false)}
        onConfirm={() => {
          setConfirm(false);
          save('version');
        }}
      />
      <ToolProgressOverlay progress={tools.progress} onCancel={tools.cancel} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  tap44: { height: 44 },
  flex: { flex: 1 },
  footerRow: { flexDirection: 'row', gap: space.md },
  head: { gap: space.md, paddingBottom: space.lg },
  grid: { paddingVertical: space.lg, gap: space.md },
  gridRow: { gap: space.md },
  gridHost: { flex: 1, paddingTop: space.lg },
});
