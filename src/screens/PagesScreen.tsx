import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useState } from 'react';
import { BackHandler, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSession } from '../app/SessionProvider';
import { useImportFromGallery } from '../app/useImport';
import { BottomSheet, SheetAction } from '../components/BottomSheet';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { EmptyState } from '../components/EmptyState';
import { Header } from '../components/Header';
import { IconButton } from '../components/IconButton';
import { PageThumbnail } from '../components/PageThumbnail';
import { ReorderableGrid } from '../components/ReorderableGrid';
import { Screen } from '../components/Screen';
import { useSnackbar } from '../components/Snackbar';
import { Text } from '../components/Text';
import { TextField } from '../components/TextField';
import { validateFileName } from '../domain/session';
import { HOME_ROUTE, type ScreenProps } from '../navigation/types';
import { layout, paper, space } from '../theme';
import { newId, pageCountLabel } from '../utils/format';

/** Session hub: page order = export order (DESIGN_SPEC §8.8). */
export function PagesScreen({ navigation }: ScreenProps<'Pages'>) {
  const { session, dispatch, discard } = useSession();
  const snackbar = useSnackbar();
  const gallery = useImportFromGallery();
  const { width } = useWindowDimensions();
  const [selected, setSelected] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);

  const pages = session?.pages ?? [];
  const cols = width >= 600 ? 3 : 2;
  const gridWidth = Math.min(width, layout.maxContentWidth + 2 * layout.gutter) - 2 * layout.gutter;
  const tile = (gridWidth - (cols - 1) * space.lg) / cols;
  const selectedIndex = pages.findIndex(p => p.id === selected);
  const selectedPage = selectedIndex >= 0 ? pages[selectedIndex] : null;

  // Android back: leaving the hub with pages asks before discarding work.
  const requestLeave = useCallback(() => {
    if (pages.length > 0) {
      setConfirmDiscard(true);
      return true;
    }
    return false;
  }, [pages.length]);

  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', requestLeave);
      return () => sub.remove();
    }, [requestLeave]),
  );

  const leave = () => {
    if (!requestLeave()) {
      navigation.navigate('Tabs', { screen: 'Home' });
    }
  };

  const doDiscard = async () => {
    setConfirmDiscard(false);
    await discard();
    navigation.reset({ index: 0, routes: [HOME_ROUTE] });
  };

  const removeSelected = () => {
    if (!selectedPage) {
      return;
    }
    const page = selectedPage;
    const index = selectedIndex;
    setSelected(null);
    dispatch({ type: 'pages/remove', pageId: page.id });
    snackbar.show({
      message: `Page ${index + 1} deleted`,
      actionLabel: 'Undo',
      onAction: () => dispatch({ type: 'pages/restore', page, index }),
      bottomOffset: 88,
    });
  };

  const move = (delta: -1 | 1) => {
    if (selectedIndex < 0) {
      return;
    }
    dispatch({ type: 'pages/move', from: selectedIndex, to: selectedIndex + delta });
    setSelected(null);
  };

  const renameCheck = renaming == null ? null : validateFileName(renaming);

  return (
    <Screen
      header={
        <Header
          title={session?.title ?? 'Scan'}
          subtitle={pageCountLabel(pages.length)}
          onBack={leave}
          divider
          actions={
            <IconButton icon="more" label="Scan options" onPress={() => setMenuOpen(true)} />
          }
        />
      }
      footer={
        pages.length > 0 ? (
          <View style={styles.footer}>
            <Button
              label="Add page"
              icon="plus"
              variant="secondary"
              onPress={() => setAddOpen(true)}
              style={styles.flex}
            />
            <Button
              label="Preview PDF"
              onPress={() => navigation.navigate('PdfPreview')}
              style={styles.flex}
              testID="pages-preview"
            />
          </View>
        ) : undefined
      }
    >
      {pages.length === 0 ? (
        <View style={styles.empty}>
          <EmptyState
            icon="pages"
            title="No pages yet"
            message="Scan a page or import photos to build your PDF."
          >
            <Button
              label="Scan document"
              icon="scan"
              onPress={() => navigation.navigate('Camera')}
              style={styles.stretch}
            />
            <Button
              label="Import from gallery"
              icon="image"
              variant="secondary"
              loading={gallery.busy}
              onPress={gallery.start}
              style={styles.stretch}
            />
          </EmptyState>
        </View>
      ) : (
        <View style={styles.gridHost}>
          <ReorderableGrid
            items={pages}
            keyOf={p => p.id}
            columns={cols}
            cellWidth={tile}
            cellHeight={tile / 0.75}
            gap={space.lg}
            contentPadding={0}
            header={
              <Text variant="callout" color={paper.textSecondary} style={styles.hint}>
                Pages appear in the PDF in this order. Long-press and drag to reorder, or tap a page
                for more.
              </Text>
            }
            renderCell={(item, i) => <PageThumbnail page={item} number={i + 1} width={tile} />}
            onPressItem={item => setSelected(item.id)}
            onReorder={(from, to) => dispatch({ type: 'pages/move', from, to })}
          />
        </View>
      )}

      <BottomSheet
        visible={!!selectedPage}
        onClose={() => setSelected(null)}
        title={`Page ${selectedIndex + 1}`}
      >
        <SheetAction
          icon="crop"
          label="Adjust edges"
          onPress={() => {
            const id = selected!;
            setSelected(null);
            navigation.navigate('Crop', { pageIds: [id], index: 0 });
          }}
        />
        <SheetAction
          icon="sliders"
          label="Filter & rotate"
          onPress={() => {
            const id = selected!;
            setSelected(null);
            navigation.navigate('Enhance', { pageIds: [id], index: 0 });
          }}
        />
        <SheetAction
          icon="arrowUp"
          label="Move earlier"
          disabled={selectedIndex <= 0}
          onPress={() => move(-1)}
        />
        <SheetAction
          icon="arrowDown"
          label="Move later"
          disabled={selectedIndex >= pages.length - 1}
          onPress={() => move(1)}
        />
        <SheetAction
          icon="copy"
          label="Duplicate"
          onPress={() => {
            dispatch({ type: 'pages/duplicate', pageId: selected!, newId: newId() });
            setSelected(null);
          }}
        />
        <SheetAction icon="trash" label="Delete page" destructive onPress={removeSelected} />
      </BottomSheet>

      <BottomSheet visible={addOpen} onClose={() => setAddOpen(false)} title="Add page">
        <SheetAction
          icon="camera"
          label="Scan with camera"
          onPress={() => {
            setAddOpen(false);
            navigation.navigate('Camera');
          }}
        />
        <SheetAction
          icon="image"
          label="Import from gallery"
          onPress={() => {
            setAddOpen(false);
            gallery.start();
          }}
        />
      </BottomSheet>

      <BottomSheet visible={menuOpen} onClose={() => setMenuOpen(false)}>
        <SheetAction
          icon="edit"
          label="Rename"
          onPress={() => {
            setMenuOpen(false);
            setRenaming(session?.title ?? '');
          }}
        />
        <SheetAction
          icon="trash"
          label="Discard scan"
          destructive
          onPress={() => {
            setMenuOpen(false);
            setConfirmDiscard(true);
          }}
        />
      </BottomSheet>

      <BottomSheet visible={renaming != null} onClose={() => setRenaming(null)} title="Rename scan">
        <View style={styles.sheetBody}>
          <TextField
            label="Name"
            value={renaming ?? ''}
            onChangeText={setRenaming}
            autoFocus
            returnKeyType="done"
            error={renameCheck && !renameCheck.ok ? renameCheck.reason : undefined}
          />
          <Button
            label="Save name"
            disabled={!renameCheck?.ok}
            onPress={() => {
              if (renameCheck?.ok) {
                dispatch({ type: 'session/rename', title: renameCheck.value });
                setRenaming(null);
              }
            }}
          />
        </View>
      </BottomSheet>

      <Dialog
        visible={confirmDiscard}
        title="Discard this scan?"
        message={`${pageCountLabel(
          pages.length,
        )} will be removed from My Doc Scanner. Your original photos are not affected.`}
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        destructive
        onConfirm={doDiscard}
        onCancel={() => setConfirmDiscard(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  stretch: { alignSelf: 'stretch' },
  footer: { flexDirection: 'row', gap: space.md },
  empty: { flex: 1, justifyContent: 'center' },
  gridHost: { flex: 1, paddingTop: space.lg },
  hint: { marginBottom: space.lg },
  sheetBody: { paddingHorizontal: layout.gutter, gap: space.lg, paddingBottom: space.sm },
});
