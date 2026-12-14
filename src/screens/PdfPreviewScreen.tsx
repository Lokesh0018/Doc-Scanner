import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  PixelRatio,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type ListViewToken,
} from 'react-native';
import { useSession } from '../app/SessionProvider';
import { Banner } from '../components/Banner';
import { BottomSheet } from '../components/BottomSheet';
import { Button } from '../components/Button';
import { Header } from '../components/Header';
import { Icon } from '../components/Icon';
import { Screen } from '../components/Screen';
import { SegmentedControl } from '../components/SegmentedControl';
import { Text } from '../components/Text';
import type { ExportQuality, PageOrientation, PageSize } from '../domain/types';
import type { ScreenProps } from '../navigation/types';
import { describeNativeError } from '../services/imaging';
import {
  PdfCancelledError,
  renderPdfPage,
  type ComposedPdf,
  type ComposeJob,
  type PdfLayoutOptions,
} from '../services/pdf';
import { elevation, layout, paper, radius, space } from '../theme';
import { formatBytes, pageCountLabel } from '../utils/format';

export const PAGE_SIZE_OPTIONS: { value: PageSize; label: string }[] = [
  { value: 'A4', label: 'A4' },
  { value: 'LETTER', label: 'Letter' },
  { value: 'ORIGINAL', label: 'Original' },
];
export const ORIENTATION_OPTIONS: { value: PageOrientation; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'portrait', label: 'Portrait' },
  { value: 'landscape', label: 'Landscape' },
];
export const QUALITY_OPTIONS: { value: ExportQuality; label: string }[] = [
  { value: 'high', label: 'High' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'small', label: 'Small' },
];

export const layoutSummary = (l: PdfLayoutOptions, idCard = false) =>
  [
    idCard ? 'ID card' : null,
    PAGE_SIZE_OPTIONS.find(o => o.value === l.pageSize)?.label,
    l.pageSize === 'ORIGINAL' || idCard
      ? null
      : ORIENTATION_OPTIONS.find(o => o.value === l.orientation)?.label,
    QUALITY_OPTIONS.find(o => o.value === l.quality)?.label,
  ]
    .filter(Boolean)
    .join(' · ');

type State =
  | { kind: 'building'; done: number; total: number }
  | { kind: 'ready'; pdf: ComposedPdf }
  | { kind: 'cancelled' }
  | { kind: 'error'; message: string };

/** Renders the ACTUAL generated PDF with the platform PdfRenderer — not the source images. */
export function PdfPreviewScreen({ navigation }: ScreenProps<'PdfPreview'>) {
  const { buildPdf, layout: pdfLayout, setLayout, session, idCardLayout } = useSession();
  const [state, setState] = useState<State>({ kind: 'building', done: 0, total: 0 });
  const jobRef = useRef<ComposeJob | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);
  const [current, setCurrent] = useState(0);
  const { width } = useWindowDimensions();
  const pageWidth = Math.min(width, layout.maxContentWidth + 2 * layout.gutter) - 2 * layout.gutter;
  const generation = useRef(0);

  const build = useCallback(() => {
    const gen = ++generation.current;
    setState({ kind: 'building', done: 0, total: 0 });
    const job = buildPdf();
    jobRef.current = job;
    const unsubscribe = job.onProgress(p => {
      if (gen === generation.current) {
        setState(s => (s.kind === 'building' ? { kind: 'building', ...p } : s));
      }
    });
    job.promise
      .then(pdf => gen === generation.current && setState({ kind: 'ready', pdf }))
      .catch(e => {
        if (gen !== generation.current) {
          return;
        }
        setState(
          e instanceof PdfCancelledError
            ? { kind: 'cancelled' }
            : { kind: 'error', message: describeNativeError(e, 'The PDF couldn’t be built.') },
        );
      })
      .finally(unsubscribe);
  }, [buildPdf]);

  useEffect(() => {
    build();
  }, [build]);

  const onViewable = useRef(({ viewableItems }: { viewableItems: ListViewToken[] }) => {
    if (viewableItems[0]?.index != null) {
      setCurrent(viewableItems[0].index);
    }
  }).current;

  const ready = state.kind === 'ready' ? state.pdf : null;

  return (
    <Screen
      header={
        <Header
          title="Preview"
          subtitle={
            ready
              ? `${pageCountLabel(ready.pageCount)} · ${formatBytes(ready.byteSize)}`
              : session?.title
          }
          onBack={() => navigation.goBack()}
          divider
        />
      }
      footer={
        <Button
          label="Save PDF…"
          icon="download"
          size="lg"
          disabled={!ready}
          onPress={() => navigation.navigate('Export')}
          testID="preview-save"
        />
      }
    >
      <Pressable
        onPress={() => setSetupOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`Page setup: ${layoutSummary(pdfLayout, idCardLayout)}`}
        accessibilityHint="Change page size, orientation and quality"
        style={styles.setup}
      >
        <Icon name="sliders" size={20} color={paper.textSecondary} />
        <Text variant="label" style={styles.flex}>
          {layoutSummary(pdfLayout, idCardLayout)}
        </Text>
        <Text variant="label" color={paper.accentText}>
          Change
        </Text>
      </Pressable>
      {idCardLayout ? (
        <Text variant="caption" color={paper.textSecondary} style={styles.idNote}>
          {ID_CARD_LAYOUT_NOTE}
        </Text>
      ) : null}

      {state.kind === 'building' ? (
        <View style={styles.center} accessibilityLiveRegion="polite">
          <ActivityIndicator color={paper.accent} />
          <Text variant="callout" color={paper.textSecondary} tabular>
            {state.total > 0
              ? `Building PDF · page ${Math.min(state.done + 1, state.total)} of ${state.total}`
              : 'Building PDF…'}
          </Text>
          <View style={styles.progressTrack}>
            <View
              style={[
                styles.progressFill,
                { width: `${state.total ? (state.done / state.total) * 100 : 0}%` },
              ]}
            />
          </View>
          <Button
            label="Cancel"
            variant="ghost"
            size="sm"
            onPress={() => jobRef.current?.cancel()}
          />
        </View>
      ) : null}

      {state.kind === 'cancelled' ? (
        <View style={styles.errorBox}>
          <Banner
            tone="info"
            title="PDF building cancelled"
            message="Nothing was saved."
            actionLabel="Build again"
            onAction={build}
          />
        </View>
      ) : null}

      {state.kind === 'error' ? (
        <View style={styles.errorBox}>
          <Banner
            tone="danger"
            title="Couldn’t build the PDF"
            message={state.message}
            actionLabel="Try again"
            onAction={build}
          />
        </View>
      ) : null}

      {ready ? (
        <View style={styles.flex}>
          <FlatList
            data={Array.from({ length: ready.pageCount }, (_, i) => i)}
            keyExtractor={i => `${ready.uri}#${i}`}
            contentContainerStyle={styles.list}
            onViewableItemsChanged={onViewable}
            viewabilityConfig={{ itemVisiblePercentThreshold: 50 }}
            initialNumToRender={2}
            windowSize={5}
            renderItem={({ item }) => (
              <PreviewPage pdfUri={ready.uri} index={item} width={pageWidth} />
            )}
          />
          <View style={styles.indicator} pointerEvents="none">
            <Text variant="caption" color="#FFFFFF" tabular>
              {current + 1} / {ready.pageCount}
            </Text>
          </View>
        </View>
      ) : null}

      <BottomSheet visible={setupOpen} onClose={() => setSetupOpen(false)} title="Page setup">
        <PageSetupForm
          value={pdfLayout}
          idCard={idCardLayout}
          onChange={next => {
            setLayout(next);
          }}
        />
        <View style={styles.sheetAction}>
          <Button label="Done" onPress={() => setSetupOpen(false)} />
        </View>
      </BottomSheet>
    </Screen>
  );
}

/** Shown wherever page setup can be changed while the ID card layout is active. */
export const ID_CARD_LAYOUT_NOTE =
  'The card is placed on one page at real size (85.6 × 54 mm), front above back. Print at 100 % (“Actual size”) to get true-size copies.';

export function PageSetupForm({
  value,
  onChange,
  idCard = false,
}: {
  value: PdfLayoutOptions;
  onChange: (v: PdfLayoutOptions) => void;
  /** ID card layout: the sheet is always portrait, so orientation is not offered. */
  idCard?: boolean;
}) {
  return (
    <View style={styles.form}>
      <View style={styles.field}>
        <Text variant="overline" color={paper.textTertiary}>
          Page size
        </Text>
        <SegmentedControl
          label="Page size"
          options={PAGE_SIZE_OPTIONS}
          value={value.pageSize}
          onChange={pageSize => onChange({ ...value, pageSize })}
        />
      </View>
      {value.pageSize !== 'ORIGINAL' && !idCard ? (
        <View style={styles.field}>
          <Text variant="overline" color={paper.textTertiary}>
            Orientation
          </Text>
          <SegmentedControl
            label="Orientation"
            options={ORIENTATION_OPTIONS}
            value={value.orientation}
            onChange={orientation => onChange({ ...value, orientation })}
          />
        </View>
      ) : null}
      <View style={styles.field}>
        <Text variant="overline" color={paper.textTertiary}>
          Quality
        </Text>
        <SegmentedControl
          label="Quality"
          options={QUALITY_OPTIONS}
          value={value.quality}
          onChange={quality => onChange({ ...value, quality })}
        />
        <Text variant="caption" color={paper.textTertiary}>
          {value.quality === 'high'
            ? '300 dpi — sharpest, largest file.'
            : value.quality === 'balanced'
            ? '200 dpi — clear text, moderate size.'
            : '130 dpi — smallest file, for sharing.'}
        </Text>
      </View>
    </View>
  );
}

function PreviewPage({ pdfUri, index, width }: { pdfUri: string; index: number; width: number }) {
  const [page, setPage] = useState<{ uri: string; width: number; height: number } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setPage(null);
    setFailed(false);
    renderPdfPage(pdfUri, index, Math.round(PixelRatio.getPixelSizeForLayoutSize(width)))
      .then(p => alive && setPage(p))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [pdfUri, index, width]);

  const aspect = page ? page.width / page.height : 210 / 297;
  return (
    <View
      style={[styles.page, { width, aspectRatio: aspect }]}
      accessible
      accessibilityLabel={`PDF page ${index + 1}`}
    >
      {page ? (
        <Image source={{ uri: page.uri }} style={StyleSheet.absoluteFill} resizeMode="contain" />
      ) : failed ? (
        <Text variant="caption" color={paper.danger}>
          Page {index + 1} couldn’t be displayed
        </Text>
      ) : (
        <ActivityIndicator color={paper.textTertiary} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  setup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 48,
    paddingHorizontal: space.md,
    marginTop: space.md,
    borderRadius: radius.md,
    backgroundColor: paper.surface,
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: paper.border,
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md },
  progressTrack: {
    width: 200,
    height: 4,
    borderRadius: 2,
    backgroundColor: paper.surfaceSunken,
    overflow: 'hidden',
  },
  progressFill: { height: 4, backgroundColor: paper.accent },
  errorBox: { paddingTop: space.lg },
  idNote: { paddingTop: space.sm, paddingHorizontal: space.xs },
  list: { paddingVertical: space.lg, gap: space.lg },
  page: {
    backgroundColor: paper.surface,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 2,
    ...elevation.e1,
  },
  indicator: {
    position: 'absolute',
    bottom: space.md,
    alignSelf: 'center',
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: radius.full,
    backgroundColor: 'rgba(7,26,53,0.85)',
  },
  form: { paddingHorizontal: layout.gutter, gap: space.xl, paddingBottom: space.lg },
  field: { gap: space.sm },
  sheetAction: { paddingHorizontal: layout.gutter },
});
