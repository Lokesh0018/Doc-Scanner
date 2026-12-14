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
import { Icon, type IconName } from '../components/Icon';
import { Screen } from '../components/Screen';
import { Text } from '../components/Text';
import { favoriteDocs } from '../domain/library';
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
const FAVORITES = 10;

export function HomeScreen({ navigation }: TabProps<'Home'>) {
  const insets = useSafeAreaInsets();
  const { session } = useSession();
  const { docs } = useLibrary();
  const gallery = useImportFromGallery();
  const pageCount = session?.pages.length ?? 0;
  const recent = docs.slice(0, RECENT);
  const favorites = favoriteDocs(docs).slice(0, FAVORITES);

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
          <Button
            label="Scan ID card (front & back)"
            icon="user"
            variant="ghost"
            onPress={() => navigation.navigate('Camera', { mode: 'idcard' })}
            testID="home-idcard"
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

        {favorites.length > 0 ? (
          <View style={styles.section}>
            <View style={styles.sectionHead}>
              <Text variant="overline" color={paper.textSecondary} accessibilityRole="header">
                Favourites
              </Text>
              <Pressable
                onPress={() => navigation.navigate('Documents', { scope: 'favorites' })}
                accessibilityRole="link"
                accessibilityLabel="See all favourites"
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
              {favorites.map(d => (
                <DocumentTile
                  key={d.id}
                  doc={d}
                  width={112}
                  onPress={() => navigation.navigate('DocumentDetail', { id: d.id })}
                />
              ))}
            </ScrollView>
          </View>
        ) : null}

        <View style={styles.section}>
          <View style={styles.sectionHead}>
            <Text variant="overline" color={paper.textSecondary} accessibilityRole="header">
              Tools
            </Text>
            <Pressable
              onPress={() => navigation.navigate('Tools')}
              accessibilityRole="link"
              accessibilityLabel="All tools"
              hitSlop={12}
              testID="home-all-tools"
            >
              <Text variant="label" color={paper.accentText}>
                All tools
              </Text>
            </Pressable>
          </View>
          <View style={styles.tools}>
            {(
              [
                [
                  'user',
                  'ID card',
                  'Scan ID card (front & back)',
                  () => navigation.navigate('Camera', { mode: 'idcard' }),
                ],
                ['qr', 'Scan QR', 'Scan QR', () => navigation.navigate('QrScanner')],
                ['merge', 'Merge PDFs', 'Merge PDFs', () => navigation.navigate('PdfMerge')],
                ['signature', 'Signatures', 'Signatures', () => navigation.navigate('Signatures')],
              ] as [IconName, string, string, () => void][]
            ).map(([icon, label, a11y, onPress]) => (
              <Pressable
                key={label}
                onPress={onPress}
                accessibilityRole="button"
                accessibilityLabel={a11y}
                android_ripple={{ color: paper.ripple }}
                style={styles.tool}
              >
                <View style={styles.toolIcon}>
                  <Icon name={icon} size={22} color={paper.accentText} />
                </View>
                <Text variant="caption" color={paper.textPrimary} align="center" numberOfLines={1}>
                  {label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        {recent.length > 0 ? (
          <View style={styles.section}>
            <View style={styles.sectionHead}>
              <Text variant="overline" color={paper.textSecondary} accessibilityRole="header">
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
  tools: { flexDirection: 'row', gap: space.sm },
  tool: {
    flex: 1,
    alignItems: 'center',
    gap: space.xs,
    paddingVertical: space.md,
    borderRadius: radius.lg,
    backgroundColor: paper.surface,
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: paper.border,
    overflow: 'hidden',
  },
  toolIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: paper.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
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
