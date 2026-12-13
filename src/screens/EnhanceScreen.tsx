import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from 'react-native';
import { useSession } from '../app/SessionProvider';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { Header } from '../components/Header';
import { Icon } from '../components/Icon';
import { IconButton } from '../components/IconButton';
import { ProgressOverlay } from '../components/ProgressOverlay';
import { Screen } from '../components/Screen';
import { Text } from '../components/Text';
import { nextRotation, outputKey } from '../domain/session';
import type { PageFilter, ScanPage } from '../domain/types';
import type { ScreenProps } from '../navigation/types';
import { describeNativeError, processPage } from '../services/imaging';
import { elevation, paper, radius, space } from '../theme';

export const FILTER_OPTIONS: { value: PageFilter; label: string }[] = [
  { value: 'original', label: 'Original' },
  { value: 'enhanced', label: 'Auto' },
  { value: 'grayscale', label: 'Grayscale' },
  { value: 'blackWhite', label: 'B & W' },
];

/** Long edge of page outputs: A4 at 300 dpi. Masters are already ≤ this after the warp. */
const OUTPUT_EDGE = 3508;
const CHIP_EDGE = 320;
const COMPARE_EDGE = 1400;

const master = (p: ScanPage) => p.croppedUri ?? p.sourceUri;

export function EnhanceScreen({ navigation, route }: ScreenProps<'Enhance'>) {
  const { session, dispatch } = useSession();
  const { pageIds, index } = route.params;
  const page = session?.pages.find(p => p.id === pageIds[index]);
  const isLast = index >= pageIds.length - 1;
  const pageCount = session?.pages.length ?? 0;

  const [chips, setChips] = useState<Partial<Record<PageFilter, string>>>({});
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [compareUri, setCompareUri] = useState<string | null>(null);
  const [comparing, setComparing] = useState(false);
  const [bulk, setBulk] = useState<{ done: number; total: number } | null>(null);
  const cancelBulk = useRef(false);
  const token = useRef(0);

  const fresh = !!page && page.processedKey === outputKey(page) && !!page.processedUri;
  const masterUri = page ? master(page) : '';
  const rotation = page?.rotation ?? 0;

  // Chip thumbnails: rendered from this page's master so the choice is concrete, not generic.
  useEffect(() => {
    if (!masterUri) {
      return;
    }
    let alive = true;
    setChips({});
    (async () => {
      for (const f of FILTER_OPTIONS) {
        try {
          const r = await processPage(masterUri, f.value, rotation, CHIP_EDGE, true);
          if (!alive) {
            return;
          }
          setChips(prev => ({ ...prev, [f.value]: r.uri }));
        } catch {
          // A missing chip preview is not fatal; the filter can still be applied.
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [masterUri, rotation]);

  // (Re)compute the page output whenever master, filter or rotation changed. Stale results from
  // rapid taps are discarded via `token`.
  const compute = useCallback(
    async (p: ScanPage) => {
      const t = ++token.current;
      setWorking(true);
      setError(null);
      try {
        const r = await processPage(master(p), p.filter, p.rotation, OUTPUT_EDGE);
        if (t === token.current) {
          dispatch({
            type: 'page/setProcessed',
            pageId: p.id,
            processedUri: r.uri,
            key: outputKey(p),
          });
        }
      } catch (e) {
        if (t === token.current) {
          setError(describeNativeError(e, 'This filter couldn’t be applied.'));
        }
      } finally {
        if (t === token.current) {
          setWorking(false);
        }
      }
    },
    [dispatch],
  );

  useEffect(() => {
    if (page && !fresh) {
      compute(page);
    }
    // Recompute only when the identity of the requested output changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page ? outputKey(page) : null]);

  useEffect(() => setCompareUri(null), [masterUri, rotation]);

  const startCompare = async () => {
    setComparing(true);
    if (!compareUri && page) {
      try {
        const r = await processPage(masterUri, 'original', rotation, COMPARE_EDGE, true);
        setCompareUri(r.uri);
      } catch {
        setComparing(false);
      }
    }
  };

  const applyToAll = async () => {
    if (!page || !session) {
      return;
    }
    const filter = page.filter;
    const targets = session.pages.filter(p => p.id !== page.id);
    cancelBulk.current = false;
    setBulk({ done: 0, total: targets.length });
    for (let i = 0; i < targets.length; i++) {
      if (cancelBulk.current) {
        break;
      }
      const p = { ...targets[i], filter };
      dispatch({ type: 'page/setFilter', pageId: p.id, filter });
      try {
        const r = await processPage(master(p), filter, p.rotation, OUTPUT_EDGE);
        dispatch({
          type: 'page/setProcessed',
          pageId: p.id,
          processedUri: r.uri,
          key: outputKey(p),
        });
      } catch {
        dispatch({ type: 'page/setError', pageId: p.id, message: 'Filter could not be applied' });
      }
      setBulk({ done: i + 1, total: targets.length });
    }
    setBulk(null);
  };

  const done = () => {
    if (isLast) {
      navigation.navigate('Pages');
    } else {
      navigation.replace('Crop', { pageIds, index: index + 1 });
    }
  };

  if (!page) {
    return (
      <Screen header={<Header onBack={() => navigation.goBack()} />}>
        <EmptyState
          icon="alert"
          title="Page not found"
          message="This page was removed from the scan."
        />
      </Screen>
    );
  }

  const shown = comparing ? compareUri : page.processedUri;
  const aspect = rotation % 180 === 0 ? page.width / page.height : page.height / page.width;

  return (
    <Screen
      header={
        <Header
          title="Enhance"
          subtitle={pageIds.length > 1 ? `Page ${index + 1} of ${pageIds.length}` : undefined}
          onBack={() => navigation.goBack()}
          actions={
            <Pressable
              onPressIn={startCompare}
              onPressOut={() => setComparing(false)}
              accessibilityRole="button"
              accessibilityLabel="Hold to compare with the original"
              style={styles.compare}
            >
              <Icon name="eye" color={paper.textPrimary} />
              <Text variant="caption">Compare</Text>
            </Pressable>
          }
        />
      }
      footer={
        <View style={styles.footer}>
          <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Filter">
            {FILTER_OPTIONS.map(f => {
              const selected = page.filter === f.value;
              return (
                <Pressable
                  key={f.value}
                  onPress={() =>
                    dispatch({ type: 'page/setFilter', pageId: page.id, filter: f.value })
                  }
                  accessibilityRole="radio"
                  accessibilityLabel={`${f.label} filter`}
                  accessibilityState={{ selected, checked: selected }}
                  style={styles.chip}
                >
                  <View style={[styles.chipThumb, selected && styles.chipSelected]}>
                    {chips[f.value] ? (
                      <Image
                        source={{ uri: chips[f.value] }}
                        style={styles.chipImage}
                        resizeMode="cover"
                      />
                    ) : (
                      <ActivityIndicator size="small" color={paper.textSecondary} />
                    )}
                  </View>
                  <Text variant="caption" color={selected ? paper.accentText : paper.textSecondary}>
                    {f.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <View style={styles.actions}>
            <IconButton
              icon="rotate"
              label="Rotate 90 degrees clockwise"
              variant="tonal"
              onPress={() =>
                dispatch({
                  type: 'page/setRotation',
                  pageId: page.id,
                  rotation: nextRotation(rotation),
                })
              }
            />
            {pageCount > 1 ? (
              <Button
                label="Apply to all"
                variant="secondary"
                size="md"
                onPress={applyToAll}
                disabled={working}
              />
            ) : null}
            <Button
              label={isLast ? 'Done' : 'Next page'}
              size="md"
              onPress={done}
              disabled={working || !fresh}
              loading={working}
              style={styles.flex}
              testID="enhance-done"
            />
          </View>
        </View>
      }
    >
      <View style={styles.canvas}>
        <View style={[styles.mat, { aspectRatio: aspect || 0.75 }]}>
          {shown ? (
            <Image source={{ uri: shown }} resizeMode="contain" style={styles.image} />
          ) : (
            <ActivityIndicator color={paper.textSecondary} />
          )}
          {working && shown && !comparing ? (
            <View style={styles.workingPill}>
              <ActivityIndicator size="small" color="#FFFFFF" />
              <Text variant="caption" color="#FFFFFF">
                Applying…
              </Text>
            </View>
          ) : null}
          {comparing ? (
            <View style={styles.workingPill}>
              <Text variant="caption" color="#FFFFFF">
                Original
              </Text>
            </View>
          ) : null}
        </View>
      </View>
      {error ? (
        <View style={styles.note}>
          <Banner
            tone="danger"
            message={error}
            actionLabel="Try again"
            onAction={() => compute(page)}
          />
        </View>
      ) : null}
      <ProgressOverlay
        visible={!!bulk}
        title="Applying filter"
        detail={bulk ? `Page ${Math.min(bulk.done + 1, bulk.total)} of ${bulk.total}` : undefined}
        progress={bulk && bulk.total ? bulk.done / bulk.total : undefined}
        onCancel={() => {
          cancelBulk.current = true;
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  canvas: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: space.lg },
  mat: {
    maxWidth: '100%',
    maxHeight: '100%',
    backgroundColor: paper.surface,
    borderRadius: radius.sm,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.e1,
  },
  image: { width: '100%', height: '100%' },
  workingPill: {
    position: 'absolute',
    top: space.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: radius.full,
    backgroundColor: 'rgba(7,26,53,0.8)',
  },
  compare: { minWidth: 64, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  note: { paddingBottom: space.md },
  footer: { gap: space.md },
  chips: { flexDirection: 'row', justifyContent: 'space-between' },
  chip: { alignItems: 'center', gap: space.xs, minWidth: 64 },
  chipThumb: {
    width: 64,
    height: 80,
    borderRadius: radius.sm,
    borderWidth: 2,
    borderColor: 'transparent',
    backgroundColor: paper.surfaceSunken,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipSelected: { borderColor: paper.accent },
  chipImage: { width: '100%', height: '100%' },
  actions: { flexDirection: 'row', alignItems: 'center', gap: space.md },
});
