import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSession } from '../app/SessionProvider';
import { usePreferences } from '../app/PreferencesProvider';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { Header } from '../components/Header';
import { Icon } from '../components/Icon';
import { Screen } from '../components/Screen';
import { Text } from '../components/Text';
import type { ScanPage } from '../domain/types';
import { HOME_ROUTE, type ScreenProps } from '../navigation/types';
import { describeNativeError, getImageInfo, type ImageInfo } from '../services/imaging';
import { importImage, pickImages } from '../services/platform';
import { layout, paper, radius, space } from '../theme';
import { newId } from '../utils/format';

type Item =
  | { key: string; uri: string; state: 'checking' }
  | { key: string; uri: string; state: 'ok'; info: ImageInfo }
  | { key: string; uri: string; state: 'error'; message: string };

const COLS = 3;

export function ImportReviewScreen({ navigation, route }: ScreenProps<'ImportReview'>) {
  const { ensureSession, addPages, session } = useSession();
  const { prefs } = usePreferences();
  const [items, setItems] = useState<Item[]>(() =>
    route.params.uris.map(uri => ({ key: newId(), uri, state: 'checking' as const })),
  );
  const { width } = useWindowDimensions();
  const gridWidth = Math.min(width, layout.maxContentWidth + 2 * layout.gutter) - 2 * layout.gutter;
  const tile = (gridWidth - (COLS - 1) * space.sm) / COLS;

  // Copy each picked photo into app-private storage first (the picker's read grant is temporary),
  // then validate the copy. Only header bytes are decoded; no full-resolution decode happens here.
  const validate = useCallback((item: Item) => {
    importImage(item.uri)
      .then(async localUri => {
        const info = await getImageInfo(localUri);
        setItems(prev =>
          prev.map(i => (i.key === item.key ? { ...i, uri: localUri, state: 'ok', info } : i)),
        );
      })
      .catch(e =>
        setItems(prev =>
          prev.map(i =>
            i.key === item.key
              ? {
                  key: i.key,
                  uri: i.uri,
                  state: 'error',
                  message: describeNativeError(e, 'Couldn’t open this photo.'),
                }
              : i,
          ),
        ),
      );
  }, []);

  // Validate decoding of every newly added item (only header bytes are read; no full decode).
  useEffect(() => {
    items.filter(i => i.state === 'checking').forEach(validate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.length]);

  const ok = useMemo(
    () => items.filter((i): i is Extract<Item, { state: 'ok' }> => i.state === 'ok'),
    [items],
  );
  const failed = items.filter(i => i.state === 'error').length;
  const checking = items.some(i => i.state === 'checking');

  const addMore = async () => {
    try {
      const uris = await pickImages();
      if (uris.length) {
        setItems(prev => [
          ...prev,
          ...uris.map(uri => ({ key: newId(), uri, state: 'checking' as const })),
        ]);
      }
    } catch {
      // Picker failure is surfaced on the Home screen path; ignore here.
    }
  };

  const remove = (key: string) => setItems(prev => prev.filter(i => i.key !== key));
  const retry = (item: Item) => {
    const reset: Item = { key: item.key, uri: item.uri, state: 'checking' };
    setItems(prev => prev.map(i => (i.key === item.key ? reset : i)));
    validate(reset);
  };

  const confirm = () => {
    ensureSession();
    const pages: ScanPage[] = ok.map(i => ({
      id: newId(),
      sourceUri: i.uri,
      width: i.info.width,
      height: i.info.height,
      rotation: 0,
      filter: prefs.defaultFilter,
      status: 'imported',
    }));
    addPages(pages);
    const ids = pages.map(p => p.id);
    // Review queue: crop each new page in order, then land on the page manager.
    navigation.reset({
      index: 2,
      routes: [HOME_ROUTE, { name: 'Pages' }, { name: 'Crop', params: { pageIds: ids, index: 0 } }],
    });
  };

  return (
    <Screen
      header={
        <Header
          title="Import"
          subtitle={`${items.length} ${items.length === 1 ? 'photo' : 'photos'} selected`}
          onBack={() => navigation.goBack()}
          divider
        />
      }
      footer={
        <View style={styles.footer}>
          <Button
            label="Add more"
            variant="secondary"
            icon="plus"
            onPress={addMore}
            style={styles.flex}
          />
          <Button
            label={ok.length ? `Continue (${ok.length})` : 'Continue'}
            disabled={checking || ok.length === 0}
            loading={checking}
            onPress={confirm}
            style={styles.flex}
            testID="import-continue"
          />
        </View>
      }
    >
      <FlatList
        data={items}
        keyExtractor={i => i.key}
        numColumns={COLS}
        columnWrapperStyle={styles.row}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <View style={styles.banners}>
            {session && session.pages.length > 0 ? (
              <Text variant="callout" color={paper.textSecondary}>
                These will be added after the {session.pages.length} page(s) already in your scan.
              </Text>
            ) : null}
            {failed > 0 ? (
              <Banner
                tone="danger"
                title={`${failed} ${failed === 1 ? 'photo' : 'photos'} couldn’t be opened`}
                message="They’ll be skipped. Tap one to retry or remove it."
              />
            ) : null}
            {items.length === 0 ? (
              <Banner tone="info" message="No photos selected. Use “Add more” to choose some." />
            ) : null}
          </View>
        }
        renderItem={({ item, index }) => (
          <Tile
            item={item}
            index={index}
            size={tile}
            onRemove={() => remove(item.key)}
            onRetry={() => retry(item)}
          />
        )}
      />
    </Screen>
  );
}

function Tile({
  item,
  index,
  size,
  onRemove,
  onRetry,
}: {
  item: Item;
  index: number;
  size: number;
  onRemove: () => void;
  onRetry: () => void;
}) {
  return (
    <View style={[styles.tile, { width: size, height: size }]}>
      {item.state !== 'error' ? (
        <Image
          source={{ uri: item.uri }}
          resizeMode="cover"
          resizeMethod="resize"
          style={StyleSheet.absoluteFill}
        />
      ) : (
        <Pressable
          onPress={onRetry}
          accessibilityRole="button"
          accessibilityLabel={`Photo ${index + 1} failed: ${item.message}. Retry`}
          style={styles.errorTile}
        >
          <Icon name="alert" color={paper.danger} />
          <Text variant="caption" color={paper.danger}>
            Retry
          </Text>
        </Pressable>
      )}
      {item.state === 'checking' ? (
        <View style={styles.checking}>
          <ActivityIndicator color={paper.accent} />
        </View>
      ) : null}
      <Pressable
        onPress={onRemove}
        accessibilityRole="button"
        accessibilityLabel={`Remove photo ${index + 1}`}
        hitSlop={8}
        style={styles.remove}
      >
        <Icon name="close" size={16} color={paper.textPrimary} strokeWidth={2} />
      </Pressable>
      <View style={styles.order}>
        <Text variant="caption" tabular>
          {index + 1}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  footer: { flexDirection: 'row', gap: space.md },
  list: { paddingVertical: space.lg, gap: space.sm },
  row: { gap: space.sm },
  banners: { gap: space.md, marginBottom: space.sm },
  tile: {
    borderRadius: radius.sm,
    overflow: 'hidden',
    backgroundColor: paper.surfaceSunken,
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: paper.border,
  },
  errorTile: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs,
    backgroundColor: paper.dangerSoft,
  },
  checking: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(245,248,252,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  remove: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.94)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  order: {
    position: 'absolute',
    left: 6,
    bottom: 6,
    minWidth: 22,
    height: 22,
    paddingHorizontal: 5,
    borderRadius: 11,
    backgroundColor: 'rgba(255,255,255,0.94)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
