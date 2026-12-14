import React, { useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  RefreshControl,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCloud } from '../app/CloudProvider';
import { useLibrary } from '../app/LibraryProvider';
import { Banner } from '../components/Banner';
import { SegmentedControl } from '../components/SegmentedControl';
import { Button } from '../components/Button';
import { DocumentTile } from '../components/DocumentTile';
import { EmptyState } from '../components/EmptyState';
import { Icon } from '../components/Icon';
import { Screen } from '../components/Screen';
import { Text } from '../components/Text';
import { filterByScope, filterByTitle, type Scope } from '../domain/library';
import type { TabProps } from '../navigation/types';
import { fonts, layout, paper, radius, space } from '../theme';

export function DocumentsScreen({ navigation, route }: TabProps<'Documents'>) {
  const insets = useSafeAreaInsets();
  const { docs, loaded } = useLibrary();
  const cloud = useCloud();
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<Scope>('all');
  const [refreshing, setRefreshing] = useState(false);
  const connected = !!cloud.connection;
  // Home → Favourites → "See all" asks for the favourites filter; consume it once.
  const requested = route.params?.scope;
  useEffect(() => {
    if (requested) {
      setScope(requested);
      navigation.setParams({ scope: undefined });
    }
  }, [requested, navigation]);
  // Favourites work without an account; the phone/cloud split only makes sense when signed in.
  const effectiveScope: Scope = connected || scope === 'favorites' ? scope : 'all';
  const localOnly = connected
    ? docs.filter(d => d.fileUri && !d.remoteId && d.sync === 'local')
    : [];
  const pdfCount = docs.filter(d => d.kind === 'pdf').length;
  const { width } = useWindowDimensions();
  const cols = width >= 600 ? 3 : 2;
  const gridWidth = Math.min(width, layout.maxContentWidth + 2 * layout.gutter) - 2 * layout.gutter;
  const tile = (gridWidth - (cols - 1) * space.lg) / cols;
  const shown = useMemo(
    () => filterByTitle(filterByScope(docs, effectiveScope), query),
    [docs, query, effectiveScope],
  );

  return (
    <Screen
      inTabs
      header={
        <View style={[styles.head, { paddingTop: insets.top + space.lg }]}>
          <View style={styles.titleRow}>
            <Text variant="title" accessibilityRole="header" style={styles.flex}>
              Documents
            </Text>
            {pdfCount >= 2 ? (
              <Button
                label="Merge PDFs"
                icon="merge"
                variant="ghost"
                size="sm"
                onPress={() => navigation.navigate('PdfMerge')}
                testID="documents-merge"
                style={styles.tap44}
              />
            ) : null}
          </View>
          {docs.length > 0 ? (
            <View style={styles.search}>
              <Icon name="search" size={18} color={paper.textSecondary} />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Search titles"
                placeholderTextColor={paper.textSecondary}
                accessibilityLabel="Search document titles"
                returnKeyType="search"
                maxFontSizeMultiplier={1.4}
                cursorColor={paper.accent}
                style={styles.searchInput}
              />
            </View>
          ) : null}
          {docs.length > 0 ? (
            <SegmentedControl
              label="Show"
              options={
                connected
                  ? [
                      { value: 'all', label: 'All' },
                      { value: 'favorites', label: 'Favourites' },
                      { value: 'phone', label: 'On this phone' },
                      { value: 'cloud', label: 'In cloud' },
                    ]
                  : [
                      { value: 'all', label: 'All' },
                      { value: 'favorites', label: 'Favourites' },
                    ]
              }
              value={effectiveScope}
              onChange={setScope}
              scrollable
            />
          ) : null}
          {connected && cloud.status === 'revoked' ? (
            <Banner
              tone="danger"
              title="You were signed out"
              message="Documents on this phone are safe. Sign in again to sync."
              actionLabel="Sign in"
              onAction={() => navigation.navigate('Connect')}
            />
          ) : connected && cloud.status === 'offline' && cloud.outbox.length ? (
            <Banner
              tone="warning"
              message={`Offline — ${cloud.outbox.length} ${
                cloud.outbox.length === 1 ? 'change' : 'changes'
              } will sync when you’re back online.`}
            />
          ) : connected && cloud.status === 'waitingWifi' ? (
            <Banner
              tone="info"
              message="Uploads are waiting for Wi-Fi (Settings → Upload over mobile data)."
            />
          ) : null}
          {localOnly.length ? (
            <Banner
              tone="info"
              message={`${localOnly.length} ${
                localOnly.length === 1 ? 'document is' : 'documents are'
              } only on this phone.`}
              actionLabel="Upload to workspace"
              onAction={() => localOnly.forEach(d => cloud.queueUpload(d.id))}
            />
          ) : null}
        </View>
      }
    >
      {loaded && docs.length === 0 ? (
        <View style={styles.empty}>
          <EmptyState
            icon="pages"
            title="No saved documents yet"
            message="PDFs you save in My Doc Scanner appear here, ready to open or share."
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
          key={cols}
          data={shown}
          keyExtractor={d => d.id}
          numColumns={cols}
          columnWrapperStyle={styles.row}
          contentContainerStyle={styles.list}
          ListEmptyComponent={
            query ? (
              <Text variant="callout" color={paper.textSecondary} align="center">
                No titles match “{query.trim()}”.
              </Text>
            ) : effectiveScope === 'favorites' ? (
              <EmptyState
                icon="star"
                title="No favourites yet"
                message="Open a document and tap the star to keep it here and at the top of Home."
              />
            ) : undefined
          }
          refreshControl={
            connected ? (
              <RefreshControl
                refreshing={refreshing}
                colors={[paper.accent]}
                onRefresh={async () => {
                  setRefreshing(true);
                  await cloud.syncNow();
                  setRefreshing(false);
                }}
              />
            ) : undefined
          }
          renderItem={({ item }) => (
            <DocumentTile
              showSync={connected}
              doc={item}
              width={tile}
              onPress={() => navigation.navigate('DocumentDetail', { id: item.id })}
            />
          )}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  tap44: { height: 44 },
  flex: { flex: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44 },
  head: { paddingHorizontal: layout.gutter, paddingBottom: space.md, gap: space.md },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 44,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: paper.surface,
    borderWidth: 1,
    borderColor: paper.borderStrong,
  },
  searchInput: { flex: 1, fontFamily: fonts.regular, fontSize: 15, color: paper.textPrimary },
  empty: { flex: 1, justifyContent: 'center' },
  stretch: { alignSelf: 'stretch' },
  list: { paddingVertical: space.md, gap: space.xl },
  row: { gap: space.lg },
});
