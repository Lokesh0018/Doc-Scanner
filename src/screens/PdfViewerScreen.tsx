import React, { useEffect, useState } from 'react';
import { Pressable, StatusBar, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLibrary } from '../app/LibraryProvider';
import { Banner } from '../components/Banner';
import { BottomSheet } from '../components/BottomSheet';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { Header } from '../components/Header';
import { IconButton } from '../components/IconButton';
import { PdfPager } from '../components/PdfPager';
import { PdfToolsSheet, type PdfTool } from '../components/PdfToolsSheet';
import { Screen } from '../components/Screen';
import { useSnackbar } from '../components/Snackbar';
import { Text } from '../components/Text';
import { TextField } from '../components/TextField';
import { parseJumpPage } from '../domain/pdfTools';
import type { ScreenProps } from '../navigation/types';
import { describeNativeError } from '../services/imaging';
import { getPdfPageCount } from '../services/pdf';
import { openFile, shareFile } from '../services/platform';
import { immersive, layout, space } from '../theme';

/** Full-screen PDF viewer: swipe pages, pinch/double-tap zoom, tap to show/hide the chrome. */
export function PdfViewerScreen({ navigation, route }: ScreenProps<'PdfViewer'>) {
  const library = useLibrary();
  const doc = library.get(route.params.id);
  const snackbar = useSnackbar();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [index, setIndex] = useState(route.params.page ?? 0);
  const [chrome, setChrome] = useState(true);
  const [count, setCount] = useState(doc?.pageCount ?? 0);
  const [jump, setJump] = useState<string | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [busy, setBusy] = useState<'share' | 'open' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const uri = doc?.kind === 'pdf' ? doc.fileUri : undefined;

  // Older entries may lack a page count: ask the file.
  useEffect(() => {
    if (doc?.pageCount) {
      setCount(doc.pageCount);
      return;
    }
    if (!uri) {
      return;
    }
    let alive = true;
    getPdfPageCount(uri)
      .then(n => alive && setCount(n))
      .catch(() => alive && setCount(0));
    return () => {
      alive = false;
    };
  }, [uri, doc?.pageCount]);

  // The document can shrink (e.g. edited elsewhere); keep the page in range.
  useEffect(() => {
    if (count > 0 && index > count - 1) {
      setIndex(count - 1);
    }
  }, [count, index]);

  if (!doc || !uri) {
    return (
      <Screen
        tone="immersive"
        header={<Header tone="immersive" onBack={() => navigation.goBack()} />}
      >
        <EmptyState
          icon="file"
          title={doc ? 'This PDF isn’t on this phone' : 'Document not found'}
          message={
            doc
              ? 'Download it from the document page to view it here.'
              : 'It may have been deleted on this or another device.'
          }
        />
      </Screen>
    );
  }

  const fileName = `${doc.title}.pdf`;
  const run = async (kind: 'share' | 'open', fn: () => Promise<void>) => {
    setBusy(kind);
    try {
      await fn();
    } catch (e) {
      snackbar.show({ message: describeNativeError(e, 'That didn’t work. Try again.') });
    } finally {
      setBusy(null);
    }
  };

  const openTool = (t: PdfTool) => {
    if (t === 'merge') {
      navigation.navigate('PdfMerge', { ids: [doc.id] });
    } else if (t === 'compress') {
      navigation.navigate('PdfCompress', { id: doc.id });
    } else if (t === 'sign') {
      navigation.navigate('PdfSign', { id: doc.id, page: index });
    } else {
      navigation.navigate('PdfPages', { id: doc.id, mode: t });
    }
  };

  const jumpTarget = jump == null ? null : parseJumpPage(jump, count);
  const go = (i: number) => setIndex(Math.max(0, Math.min(count - 1, i)));

  return (
    <View style={styles.root}>
      <StatusBar hidden={!chrome} barStyle="light-content" />
      {count > 0 ? (
        <PdfPager
          uri={uri}
          count={count}
          index={Math.min(index, count - 1)}
          onIndexChange={setIndex}
          onTap={() => setChrome(c => !c)}
          width={width}
          height={height}
        />
      ) : (
        <View style={styles.center}>
          <Text variant="callout" color={immersive.textSecondary}>
            Opening…
          </Text>
        </View>
      )}

      {chrome ? (
        <View style={[styles.top, styles.scrim]}>
          <Header
            tone="immersive"
            title={doc.title}
            onBack={() => navigation.goBack()}
            actions={
              <>
                <IconButton
                  icon="share"
                  label="Share"
                  variant="immersive"
                  disabled={busy != null}
                  onPress={() => run('share', () => shareFile(uri, fileName, doc.mimeType))}
                />
                <IconButton
                  icon="open"
                  label="Open in another app"
                  variant="immersive"
                  disabled={busy != null}
                  onPress={() =>
                    run('open', async () => {
                      if (!(await openFile(uri, doc.mimeType))) {
                        setNotice('No app on this phone can open PDFs. You can share it instead.');
                      }
                    })
                  }
                />
                <IconButton
                  icon="tools"
                  label="PDF tools"
                  variant="immersive"
                  onPress={() => setToolsOpen(true)}
                />
              </>
            }
          />
          {notice ? (
            <View style={styles.notice}>
              <Banner
                tone="immersive"
                message={notice}
                actionLabel="Dismiss"
                onAction={() => setNotice(null)}
              />
            </View>
          ) : null}
        </View>
      ) : null}

      {chrome && count > 0 ? (
        <View style={[styles.bottom, styles.scrim, { paddingBottom: insets.bottom + space.sm }]}>
          <IconButton
            icon="chevronLeft"
            label="Previous page"
            variant="immersive"
            disabled={index <= 0}
            onPress={() => go(index - 1)}
          />
          <Pressable
            onPress={() => setJump(String(index + 1))}
            accessibilityRole="button"
            accessibilityLabel={`Page ${index + 1} of ${count}. Jump to page`}
            android_ripple={{ color: immersive.ripple }}
            style={styles.counter}
          >
            <Text variant="bodyStrong" color={immersive.text} tabular>
              {index + 1} / {count}
            </Text>
          </Pressable>
          <IconButton
            icon="chevronRight"
            label="Next page"
            variant="immersive"
            disabled={index >= count - 1}
            onPress={() => go(index + 1)}
          />
        </View>
      ) : null}

      <BottomSheet visible={jump != null} onClose={() => setJump(null)} title="Go to page">
        <View style={styles.sheet}>
          <TextField
            label={`Page (1–${count})`}
            value={jump ?? ''}
            onChangeText={setJump}
            keyboardType="number-pad"
            autoFocus
            selectTextOnFocus
            returnKeyType="go"
            onSubmitEditing={() => {
              if (jumpTarget != null) {
                go(jumpTarget);
                setJump(null);
              }
            }}
            error={
              jump && jump.trim() && jumpTarget == null
                ? `Enter a number from 1 to ${count}.`
                : undefined
            }
          />
          <Button
            label="Go"
            disabled={jumpTarget == null}
            onPress={() => {
              if (jumpTarget != null) {
                go(jumpTarget);
                setJump(null);
              }
            }}
          />
        </View>
      </BottomSheet>

      <PdfToolsSheet
        visible={toolsOpen}
        doc={doc}
        onClose={() => setToolsOpen(false)}
        onPick={openTool}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: immersive.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  scrim: { backgroundColor: immersive.topScrim },
  top: { position: 'absolute', left: 0, right: 0, top: 0 },
  notice: { paddingHorizontal: layout.gutter, paddingBottom: space.md },
  bottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: space.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.lg,
  },
  counter: {
    minWidth: 96,
    minHeight: 48,
    paddingHorizontal: space.lg,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: immersive.surfaceRaised,
  },
  sheet: { paddingHorizontal: layout.gutter, gap: space.lg, paddingBottom: space.sm },
});
