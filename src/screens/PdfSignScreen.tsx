import { usePreventRemove } from '@react-navigation/native';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  PanResponder,
  PixelRatio,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useCloud } from '../app/CloudProvider';
import { useLibrary } from '../app/LibraryProvider';
import { usePdfTools } from '../app/usePdfTools';
import { useSignatures } from '../app/useSignatures';
import { AddSignatureSheet } from '../components/AddSignatureSheet';
import { Banner } from '../components/Banner';
import { BottomSheet, SheetAction } from '../components/BottomSheet';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { EmptyState } from '../components/EmptyState';
import { Header } from '../components/Header';
import { Icon } from '../components/Icon';
import { IconButton } from '../components/IconButton';
import { containRotated, PdfPageThumb, usePdfPageImage } from '../components/PdfPageThumb';
import { Screen } from '../components/Screen';
import { SignatureImage } from '../components/SignatureImage';
import { useSnackbar } from '../components/Snackbar';
import { Text } from '../components/Text';
import type { LibraryDoc } from '../domain/library';
import { allPages, canSaveNewVersion, EDIT_OPTIONS, toolEligibility } from '../domain/pdfTools';
import {
  countByPage,
  initialRect,
  moveRect,
  nudgeRect,
  resizeFromCorner,
  scaleRect,
  signedTitle,
  signSources,
  SIZE_STEP,
  touchDistance,
  type Nudge,
  type Placement,
  type Rect,
  type Signature,
} from '../domain/signatures';
import type { ScreenProps } from '../navigation/types';
import { describeNativeError } from '../services/imaging';
import { saveDocument, shareFile } from '../services/platform';
import { elevation, layout, paper, radius, space } from '../theme';
import { newId, pageCountLabel } from '../utils/format';
import { ImagePagesNotice, NotEligible, ToolProgressOverlay } from './pdfToolsShared';

/** Sign a PDF: choose a page, place saved signatures (drag, pinch/handle resize), save. */
export function PdfSignScreen({ navigation, route }: ScreenProps<'PdfSign'>) {
  const library = useLibrary();
  const doc = library.get(route.params.id);
  if (!doc || toolEligibility(doc) !== 'ok') {
    return (
      <Screen header={<Header title="Sign" onBack={() => navigation.goBack()} />}>
        <NotEligible doc={doc} />
      </Screen>
    );
  }
  return <SignPdf doc={doc} navigation={navigation} initialPage={route.params.page} />;
}

type Nav = ScreenProps<'PdfSign'>['navigation'];
type Saved = { id: string; title: string; mode: 'version' | 'copy' };

const DEFAULT_PAGE_ASPECT = 210 / 297;

function SignPdf({
  doc,
  navigation,
  initialPage,
}: {
  doc: LibraryDoc;
  navigation: Nav;
  initialPage?: number;
}) {
  const uri = doc.fileUri!;
  const count = doc.pageCount;
  const library = useLibrary();
  const cloud = useCloud();
  const snackbar = useSnackbar();
  const tools = usePdfTools();
  const sigs = useSignatures();
  const { width } = useWindowDimensions();

  const startPage =
    initialPage != null && initialPage >= 0 && initialPage < count
      ? initialPage
      : count === 1
      ? 0
      : null;
  const [page, setPage] = useState<number | null>(startPage);
  const [placements, setPlacements] = useState<Placement[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [aspects, setAspects] = useState<Record<number, number>>({});
  const [picking, setPicking] = useState(false);
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [leaving, setLeaving] = useState<null | (() => void)>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [busy, setBusy] = useState<'share' | 'save' | null>(null);
  /** Ids present when "Add a new signature" was chosen: the next new one is placed automatically. */
  const awaiting = useRef<Set<string> | null>(null);

  const replaceable = canSaveNewVersion(doc, cloud.outbox);
  const inCloud = !!doc.remoteId && !!cloud.connection;
  const perPage = countByPage(placements);
  const onPage = page == null ? [] : placements.filter(p => p.page === page);
  const active = placements.find(p => p.key === selected) ?? null;

  usePreventRemove(placements.length > 0 && !saved, ({ data }) => {
    setLeaving(() => () => navigation.dispatch(data.action));
  });

  const sigName = (id: string) => sigs.signatures.find(s => s.id === id)?.name ?? 'Signature';

  const place = (s: Signature, onto: number) => {
    const pageAspect = aspects[onto] ?? DEFAULT_PAGE_ASPECT;
    const base = initialRect(s.width / s.height, pageAspect);
    const stagger = (perPage[onto] ?? 0) * 0.04;
    const rect = moveRect(base, stagger, -stagger);
    const p: Placement = { ...rect, key: newId(), page: onto, signatureId: s.id, uri: s.uri };
    setPlacements(ps => [...ps, p]);
    setSelected(p.key);
  };

  // A signature added from this screen (camera / gallery → editor → back) is placed right away.
  useEffect(() => {
    const before = awaiting.current;
    if (!before || page == null) {
      return;
    }
    const fresh = sigs.signatures.find(s => !before.has(s.id));
    if (fresh) {
      awaiting.current = null;
      place(fresh, page);
    }
    // place() is recreated every render; only new signatures should trigger this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sigs.signatures]);

  const update = (key: string, rect: Rect) =>
    setPlacements(ps => ps.map(p => (p.key === key ? { ...p, ...rect } : p)));

  const removePlacement = (key: string) => {
    const before = placements;
    setPlacements(ps => ps.filter(p => p.key !== key));
    setSelected(null);
    snackbar.show({
      message: 'Signature removed',
      actionLabel: 'Undo',
      onAction: () => setPlacements(before),
      bottomOffset: 88,
    });
  };

  const save = async (mode: 'version' | 'copy') => {
    setError(null);
    try {
      const out = await tools.run('Signing…', [signSources(uri, count, placements)], EDIT_OPTIONS);
      if (!out) {
        return;
      }
      if (mode === 'version') {
        await tools.replace(doc, out[0]!);
        setSaved({ id: doc.id, title: doc.title, mode });
      } else {
        const name = signedTitle(doc.title);
        const id = await tools.saveNew(out[0]!, name);
        setSaved({ id, title: name, mode });
      }
      setPlacements([]);
      setSelected(null);
    } catch (e) {
      setError(describeNativeError(e, 'The signed PDF couldn’t be saved.'));
    }
  };

  // ---------- after saving: share / export ----------
  if (saved) {
    const result = library.get(saved.id);
    const file = result?.fileUri;
    const exportRun = async (kind: 'share' | 'save') => {
      if (!file) {
        return;
      }
      setBusy(kind);
      try {
        if (kind === 'share') {
          await shareFile(file, `${saved.title}.pdf`, 'application/pdf');
        } else {
          const r = await saveDocument(file, saved.title);
          if (r.status === 'saved') {
            snackbar.show({ message: `Saved as ${r.displayName}` });
          }
        }
      } catch (e) {
        snackbar.show({ message: describeNativeError(e, 'That didn’t work. Try again.') });
      } finally {
        setBusy(null);
      }
    };
    return (
      <Screen
        header={<Header title="Signed" onBack={() => navigation.goBack()} backIcon="close" />}
        footer={
          <View style={styles.doneFooter}>
            <View style={styles.footerRow}>
              <Button
                label="Share"
                icon="share"
                variant="secondary"
                disabled={!file}
                loading={busy === 'share'}
                onPress={() => exportRun('share')}
                style={styles.flex}
              />
              <Button
                label="Save to folder…"
                icon="download"
                variant="secondary"
                disabled={!file}
                loading={busy === 'save'}
                onPress={() => exportRun('save')}
                style={styles.flex}
              />
            </View>
            <Button
              label="Open document"
              icon="file"
              size="lg"
              onPress={() =>
                saved.mode === 'copy'
                  ? navigation.replace('DocumentDetail', { id: saved.id })
                  : navigation.goBack()
              }
            />
          </View>
        }
      >
        <EmptyState
          icon="check"
          title={saved.mode === 'copy' ? `Saved as “${saved.title}”` : 'Signed and saved'}
          message={
            saved.mode === 'version' && inCloud
              ? 'The signed PDF is the new version and is uploading to your workspace.'
              : 'The signed PDF is in your library. Share it or save a copy to a folder.'
          }
        />
      </Screen>
    );
  }

  const leave = () => navigation.goBack();
  const back = page != null && count > 1 ? () => setPage(null) : leave;
  const n = placements.length;

  return (
    <Screen
      header={
        <Header
          title="Sign"
          subtitle={
            page == null
              ? `${doc.title} · ${pageCountLabel(count)}`
              : `Page ${page + 1} of ${count}`
          }
          onBack={back}
          backLabel={page != null && count > 1 ? 'All pages' : 'Back'}
          divider
        />
      }
      footer={
        <View style={styles.footerRow}>
          <Button
            label="Save as copy"
            variant="secondary"
            disabled={n === 0}
            onPress={() => save('copy')}
            style={styles.flex}
          />
          <Button
            label="Save"
            disabled={n === 0 || !replaceable.ok}
            accessibilityHint="Replaces this document with the signed pages"
            onPress={() => setConfirm(true)}
            style={styles.flex}
          />
        </View>
      }
    >
      {page == null ? (
        <PageGrid
          uri={uri}
          count={count}
          width={width}
          perPage={perPage}
          header={
            <View style={styles.head}>
              <ImagePagesNotice />
              {!replaceable.ok ? <Banner tone="warning" message={replaceable.reason} /> : null}
              {error ? <Banner tone="danger" message={error} /> : null}
              <Text variant="callout" color={paper.textSecondary}>
                {n > 0
                  ? `${n} ${
                      n === 1 ? 'signature' : 'signatures'
                    } placed. Choose a page to add more.`
                  : 'Choose the page to sign.'}
              </Text>
            </View>
          }
          onPick={i => {
            setSelected(null);
            setPage(i);
          }}
        />
      ) : (
        <View style={styles.flex}>
          <View style={styles.headCompact}>
            <ImagePagesNotice />
            {error ? <Banner tone="danger" message={error} /> : null}
          </View>
          <PlacePage
            uri={uri}
            index={page}
            placements={onPage}
            selected={selected}
            nameOf={sigName}
            onSelect={setSelected}
            onChange={update}
            onAspect={a => setAspects(m => (m[page] === a ? m : { ...m, [page]: a }))}
          />
          <View style={styles.toolbar}>
            {active ? (
              <View style={styles.tools} accessibilityLabel="Adjust signature">
                <IconButton
                  icon="chevronLeft"
                  label="Move left"
                  onPress={() => update(active.key, nudgeRect(active, 'left'))}
                />
                {(['up', 'down'] as Nudge[]).map(d => (
                  <IconButton
                    key={d}
                    icon={d === 'up' ? 'chevronUp' : 'chevronDown'}
                    label={d === 'up' ? 'Move up' : 'Move down'}
                    onPress={() => update(active.key, nudgeRect(active, d))}
                  />
                ))}
                <IconButton
                  icon="chevronRight"
                  label="Move right"
                  onPress={() => update(active.key, nudgeRect(active, 'right'))}
                />
                <IconButton
                  icon="minus"
                  label="Make smaller"
                  onPress={() => update(active.key, scaleRect(active, 1 / SIZE_STEP))}
                />
                <IconButton
                  icon="plus"
                  label="Make larger"
                  onPress={() => update(active.key, scaleRect(active, SIZE_STEP))}
                />
                <IconButton
                  icon="trash"
                  label="Remove signature"
                  color={paper.danger}
                  onPress={() => removePlacement(active.key)}
                />
              </View>
            ) : (
              <Text variant="caption" color={paper.textSecondary} align="center">
                {onPage.length
                  ? 'Tap a signature to move or resize it. Pinch or drag the corner to resize.'
                  : 'Add a signature, then drag it into place.'}
              </Text>
            )}
            <View style={styles.footerRow}>
              <IconButton
                icon="chevronLeft"
                label="Previous page"
                variant="tonal"
                disabled={page <= 0}
                onPress={() => {
                  setSelected(null);
                  setPage(page - 1);
                }}
              />
              <Button
                label="Add signature"
                icon="signature"
                size="md"
                onPress={() => setPicking(true)}
                style={styles.flex}
              />
              <IconButton
                icon="chevronRight"
                label="Next page"
                variant="tonal"
                disabled={page >= count - 1}
                onPress={() => {
                  setSelected(null);
                  setPage(page + 1);
                }}
              />
            </View>
          </View>
        </View>
      )}

      <BottomSheet visible={picking} onClose={() => setPicking(false)} title="Choose a signature">
        {sigs.signatures.length === 0 ? (
          <View style={styles.sheetNote}>
            <Text variant="callout" color={paper.textSecondary}>
              You have no saved signatures yet.
            </Text>
          </View>
        ) : (
          <ScrollView style={styles.sigList} contentContainerStyle={styles.sigListContent}>
            {sigs.signatures.map(s => (
              <Pressable
                key={s.id}
                onPress={() => {
                  setPicking(false);
                  if (page != null) {
                    place(s, page);
                  }
                }}
                accessibilityRole="button"
                accessibilityLabel={`Place ${s.name}`}
                android_ripple={{ color: paper.ripple }}
                style={styles.sigRow}
              >
                <SignatureImage uri={s.uri} label={s.name} style={styles.sigThumb} />
                <Text variant="bodyStrong" numberOfLines={1} style={styles.flex}>
                  {s.name}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        )}
        <SheetAction
          icon="plus"
          label="Add a new signature"
          onPress={() => {
            setPicking(false);
            setAdding(true);
          }}
        />
      </BottomSheet>

      <AddSignatureSheet
        visible={adding}
        onClose={() => setAdding(false)}
        onCamera={() => {
          awaiting.current = new Set(sigs.signatures.map(s => s.id));
          navigation.navigate('SignatureCapture');
        }}
        onPicked={pickedUri => {
          awaiting.current = new Set(sigs.signatures.map(s => s.id));
          navigation.navigate('SignatureEditor', { sourceUri: pickedUri });
        }}
      />

      <Dialog
        visible={confirm}
        title="Save the signed document?"
        message={
          inCloud
            ? 'The signed pages become the new version and sync to your other devices. Earlier versions stay in your workspace history.'
            : 'The PDF on this phone is replaced by the signed pages. To keep the original, use Save as copy.'
        }
        confirmLabel="Save"
        onCancel={() => setConfirm(false)}
        onConfirm={() => {
          setConfirm(false);
          save('version');
        }}
      />
      <Dialog
        visible={!!leaving}
        title="Discard signatures?"
        message="The signatures you placed haven’t been saved to the document."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        destructive
        onCancel={() => setLeaving(null)}
        onConfirm={() => {
          const go = leaving;
          setLeaving(null);
          go?.();
        }}
      />
      <ToolProgressOverlay progress={tools.progress} onCancel={tools.cancel} />
    </Screen>
  );
}

// ---------- page grid ----------

function PageGrid({
  uri,
  count,
  width,
  perPage,
  header,
  onPick,
}: {
  uri: string;
  count: number;
  width: number;
  perPage: Record<number, number>;
  header: React.ReactElement;
  onPick: (index: number) => void;
}) {
  const cols = width >= 600 ? 4 : 3;
  const gridWidth = Math.min(width, layout.maxContentWidth + 2 * layout.gutter) - 2 * layout.gutter;
  const tile = (gridWidth - (cols - 1) * space.md) / cols;
  return (
    <FlatList
      data={allPages(count)}
      keyExtractor={i => String(i)}
      numColumns={cols}
      key={cols}
      columnWrapperStyle={styles.gridRow}
      contentContainerStyle={styles.grid}
      initialNumToRender={12}
      windowSize={5}
      ListHeaderComponent={header}
      renderItem={({ item }) => {
        const k = perPage[item] ?? 0;
        return (
          <Pressable
            onPress={() => onPick(item)}
            accessibilityRole="button"
            accessibilityLabel={`Page ${item + 1}${
              k ? `, ${k} ${k === 1 ? 'signature' : 'signatures'}` : ''
            }. Sign this page`}
            android_ripple={{ color: paper.ripple }}
          >
            <PdfPageThumb
              uri={uri}
              index={item}
              width={tile}
              number={item + 1}
              selected={k > 0}
              corner={
                k > 0 ? (
                  <View style={styles.countPill} importantForAccessibility="no">
                    <Icon name="signature" size={14} color={paper.onAccent} />
                    <Text variant="caption" color={paper.onAccent} tabular>
                      {k}
                    </Text>
                  </View>
                ) : undefined
              }
            />
          </Pressable>
        );
      }}
    />
  );
}

// ---------- placement editor ----------

function PlacePage({
  uri,
  index,
  placements,
  selected,
  nameOf,
  onSelect,
  onChange,
  onAspect,
}: {
  uri: string;
  index: number;
  placements: Placement[];
  selected: string | null;
  nameOf: (signatureId: string) => string;
  onSelect: (key: string | null) => void;
  onChange: (key: string, rect: Rect) => void;
  onAspect: (aspect: number) => void;
}) {
  const [area, setArea] = useState<{ w: number; h: number } | null>(null);
  const { image, failed } = usePdfPageImage(
    area ? uri : undefined,
    index,
    area ? PixelRatio.getPixelSizeForLayoutSize(area.w) : 0,
  );
  const aspect = image ? image.width / image.height : null;
  useEffect(() => {
    if (aspect) {
      onAspect(aspect);
    }
    // onAspect is an inline callback; report only when the page's aspect changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aspect, index]);
  const box = area && aspect ? containRotated(aspect, 0, area.w, area.h) : null;

  return (
    <View
      style={styles.area}
      onLayout={e => setArea({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
    >
      {failed ? (
        <Text variant="callout" color={paper.danger}>
          Page {index + 1} couldn’t be displayed
        </Text>
      ) : image && box ? (
        <View style={[styles.page, { width: box.shownW, height: box.shownH }]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => onSelect(null)}
            accessible={false}
          >
            <Image
              source={{ uri: image.uri }}
              style={StyleSheet.absoluteFill}
              resizeMode="contain"
              accessible={false}
            />
          </Pressable>
          {placements.map((p, i) => (
            <StampBox
              key={p.key}
              placement={p}
              boxW={box.shownW}
              boxH={box.shownH}
              selected={p.key === selected}
              label={`${nameOf(p.signatureId)}, signature ${i + 1} on page ${index + 1}`}
              onSelect={() => onSelect(p.key)}
              onChange={r => onChange(p.key, r)}
            />
          ))}
        </View>
      ) : (
        <ActivityIndicator color={paper.textSecondary} />
      )}
    </View>
  );
}

const HANDLE = 28;

/** One placed signature: drag to move, pinch or drag the corner handle to resize (aspect kept). */
function StampBox({
  placement,
  boxW,
  boxH,
  selected,
  label,
  onSelect,
  onChange,
}: {
  placement: Placement;
  boxW: number;
  boxH: number;
  selected: boolean;
  label: string;
  onSelect: () => void;
  onChange: (r: Rect) => void;
}) {
  const latest = useRef({ placement, boxW, boxH, onSelect, onChange });
  latest.current = { placement, boxW, boxH, onSelect, onChange };

  const body = useMemo(() => {
    let start: Rect = placement;
    let pinch: { d: number; rect: Rect } | null = null;
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        start = latest.current.placement;
        pinch = null;
        latest.current.onSelect();
      },
      onPanResponderMove: (e, g) => {
        const L = latest.current;
        const touches = e.nativeEvent.touches;
        if (touches.length >= 2) {
          const d = touchDistance(
            { x: touches[0]!.pageX, y: touches[0]!.pageY },
            { x: touches[1]!.pageX, y: touches[1]!.pageY },
          );
          if (!pinch) {
            pinch = { d: Math.max(1, d), rect: L.placement };
            return;
          }
          L.onChange(scaleRect(pinch.rect, d / pinch.d));
        } else if (!pinch) {
          // After a pinch, wait for a new touch before dragging (no jump to the old start).
          L.onChange(moveRect(start, g.dx / L.boxW, g.dy / L.boxH));
        }
      },
      onPanResponderRelease: () => {
        pinch = null;
      },
      onPanResponderTerminate: () => {
        pinch = null;
      },
    });
    // Created once; reads the latest props through the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handle = useMemo(() => {
    let start: Rect = placement;
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        start = latest.current.placement;
        latest.current.onSelect();
      },
      onPanResponderMove: (_, g) => {
        const L = latest.current;
        L.onChange(resizeFromCorner(start, g.dx / L.boxW, g.dy / L.boxH));
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const left = placement.x * boxW;
  const top = placement.y * boxH;
  const w = placement.width * boxW;
  const h = placement.height * boxH;
  return (
    <View style={[styles.stamp, { left, top, width: w, height: h }]}>
      {selected ? <View style={styles.stampSelected} pointerEvents="none" /> : null}
      <View
        style={StyleSheet.absoluteFill}
        accessible
        accessibilityRole="button"
        accessibilityLabel={`${label}${selected ? ', selected' : ''}`}
        accessibilityHint="Drag to move. The toolbar below moves and resizes it."
        accessibilityActions={[{ name: 'activate' }]}
        onAccessibilityAction={() => onSelect()}
        {...body.panHandlers}
      >
        <Image
          source={{ uri: placement.uri }}
          style={StyleSheet.absoluteFill}
          resizeMode="stretch"
          accessible={false}
        />
      </View>
      {selected ? (
        <View
          style={styles.handleHit}
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          {...handle.panHandlers}
        >
          <View style={styles.handle} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  footerRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  doneFooter: { gap: space.sm },
  head: { gap: space.md, paddingBottom: space.lg },
  headCompact: { gap: space.sm, paddingTop: space.md },
  grid: { paddingVertical: space.lg, gap: space.md },
  gridRow: { gap: space.md },
  area: { flex: 1, alignItems: 'center', justifyContent: 'center', marginVertical: space.md },
  // No border: stamp fractions are relative to this exact box (the rendered page).
  page: { backgroundColor: paper.surface, ...elevation.e1 },
  toolbar: { gap: space.sm, paddingBottom: space.sm },
  tools: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' },
  stamp: { position: 'absolute' },
  stampSelected: {
    position: 'absolute',
    left: -2,
    top: -2,
    right: -2,
    bottom: -2,
    borderWidth: 1.5,
    borderColor: paper.accent,
    borderStyle: 'dashed',
    backgroundColor: 'rgba(8,125,187,0.06)',
  },
  handleHit: {
    position: 'absolute',
    right: -22,
    bottom: -22,
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  handle: {
    width: HANDLE / 1.4,
    height: HANDLE / 1.4,
    borderRadius: HANDLE,
    backgroundColor: paper.accent,
    borderWidth: 2,
    borderColor: paper.surface,
  },
  countPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 6,
    height: 24,
    borderRadius: radius.full,
    backgroundColor: paper.accent,
  },
  sheetNote: { paddingHorizontal: layout.gutter, paddingBottom: space.sm },
  sigList: { maxHeight: 320 },
  sigListContent: { paddingHorizontal: layout.gutter, gap: space.sm, paddingBottom: space.sm },
  sigRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56 },
  sigThumb: { width: 112, height: 56 },
});
