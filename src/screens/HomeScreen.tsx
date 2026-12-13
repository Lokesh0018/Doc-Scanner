import React from 'react';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLibrary } from '../app/LibraryProvider';
import { useSession } from '../app/SessionProvider';
import { useImportFromGallery } from '../app/useImport';
import { Banner } from '../components/Banner';
import { useAppUpdate } from '../app/useAppUpdate';
import { Button } from '../components/Button';
import { DocumentTile } from '../components/DocumentTile';
import { Screen } from '../components/Screen';
import { Text } from '../components/Text';
import type { TabProps } from '../navigation/types';
import { paper, radius, space } from '../theme';
import { pageCountLabel } from '../utils/format';

const STEPS = [
  {
    n: '1',
    title: 'Capture or import',
    body: 'Photograph a page or pick photos you already have.',
  },
  { n: '2', title: 'Adjust each page', body: 'Straighten edges and choose how the page looks.' },
  { n: '3', title: 'Save as PDF', body: 'Keep it in the app, save a copy anywhere, or share it.' },
];

const RECENT = 6;

export function HomeScreen({ navigation }: TabProps<'Home'>) {
  const insets = useSafeAreaInsets();
  const { session } = useSession();
  const { docs } = useLibrary();
  const gallery = useImportFromGallery();
  const pageCount = session?.pages.length ?? 0;
  const recent = docs.slice(0, RECENT);

  const update = useAppUpdate();

  return (
    <Screen
      scroll
      inTabs
      header={
        <View style={[styles.brand, { paddingTop: insets.top + space.xl }]}>
          <Image
            source={require('../assets/brand/logo-mark.png')}
            style={styles.mark}
            accessibilityIgnoresInvertColors
            accessible={false}
          />
          <View style={styles.brandText}>
            <Text variant="title" accessibilityRole="header">
              My Doc Scanner
            </Text>
            <Text variant="callout" color={paper.textSecondary}>
              by SHM Technologies · Works offline
            </Text>
          </View>
        </View>
      }
      footer={
        <View style={styles.actions}>
          <Button
            label="Scan document"
            icon="scan"
            size="lg"
            onPress={() => navigation.navigate('Camera')}
            testID="home-scan"
          />
          <Button
            label="Import from gallery"
            icon="image"
            size="lg"
            variant="secondary"
            loading={gallery.busy}
            onPress={gallery.start}
            testID="home-import"
          />
        </View>
      }
    >
      <View style={styles.content}>
        {update.available && update.release ? (
          <Banner
            tone="info"
            title={`Update available: ${update.release.versionName}`}
            message={
              update.phase.kind === 'downloading'
                ? `Downloading… ${Math.round(update.phase.progress * 100)}%`
                : update.phase.kind === 'needsPermission'
                ? 'Allow “Install unknown apps” for My Doc Scanner in the screen that opened, then tap Install again.'
                : update.phase.kind === 'error'
                ? update.phase.message
                : update.release.notes || 'A newer version of My Doc Scanner is ready to install.'
            }
            actionLabel={update.phase.kind === 'downloading' ? undefined : 'Install'}
            onAction={update.install}
          />
        ) : null}
        {pageCount > 0 ? (
          <Banner
            tone="info"
            title="Unfinished scan"
            message={`${session?.title} · ${pageCountLabel(pageCount)}`}
            actionLabel="Continue"
            onAction={() => navigation.navigate('Pages')}
          />
        ) : null}

        {recent.length > 0 ? (
          <View style={styles.section}>
            <View style={styles.sectionHead}>
              <Text variant="overline" color={paper.textSecondary}>
                Recent
              </Text>
              <Pressable
                onPress={() => navigation.navigate('Documents')}
                accessibilityRole="link"
                accessibilityLabel="See all documents"
                hitSlop={12}
              >
                <Text variant="label" color={paper.accentText}>
                  See all
                </Text>
              </Pressable>
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.recentRow}
            >
              {recent.map(d => (
                <DocumentTile
                  key={d.id}
                  doc={d}
                  width={112}
                  onPress={() => navigation.navigate('DocumentDetail', { id: d.id })}
                />
              ))}
            </ScrollView>
          </View>
        ) : (
          <View style={styles.section}>
            <Text variant="overline" color={paper.textSecondary}>
              How it works
            </Text>
            {STEPS.map(s => (
              <View key={s.n} style={styles.step}>
                <View style={styles.stepNum}>
                  <Text variant="label" color={paper.accentText} tabular>
                    {s.n}
                  </Text>
                </View>
                <View style={styles.stepText}>
                  <Text variant="bodyStrong">{s.title}</Text>
                  <Text variant="callout" color={paper.textSecondary}>
                    {s.body}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  brand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.xl,
    paddingBottom: space.xxl,
  },
  mark: { width: 48, height: 48 },
  brandText: { flex: 1, gap: 2 },
  content: { gap: space.xxl, paddingTop: space.sm },
  section: { gap: space.lg },
  sectionHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  recentRow: { gap: space.md, paddingRight: space.xl },
  step: { flexDirection: 'row', gap: space.lg, alignItems: 'flex-start' },
  stepNum: {
    width: 32,
    height: 32,
    borderRadius: radius.full,
    backgroundColor: paper.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepText: { flex: 1, gap: 2 },
  actions: { gap: space.md },
});
