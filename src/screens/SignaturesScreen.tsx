import React, { useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from 'react-native';
import { useSignatures } from '../app/useSignatures';
import { AddSignatureSheet } from '../components/AddSignatureSheet';
import { BottomSheet, SheetAction } from '../components/BottomSheet';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { formatDate } from '../components/DocumentTile';
import { EmptyState } from '../components/EmptyState';
import { Header } from '../components/Header';
import { Icon } from '../components/Icon';
import { IconButton } from '../components/IconButton';
import { Screen } from '../components/Screen';
import { SignatureCropSheet } from '../components/SignatureCropSheet';
import { SignatureImage } from '../components/SignatureImage';
import { useSnackbar } from '../components/Snackbar';
import { Text } from '../components/Text';
import { TextField } from '../components/TextField';
import {
  clampSignatureName,
  FULL_CROP,
  isFullCrop,
  type Rect,
  type Signature,
} from '../domain/signatures';
import type { ScreenProps } from '../navigation/types';
import { describeNativeError } from '../services/imaging';
import { cropSignaturePng, saveSignaturePng, shareSignaturePng } from '../services/signature';
import { layout, paper, radius, space } from '../theme';

/** My signatures: saved transparent PNGs — add, rename, crop, export, delete. */
export function SignaturesScreen({ navigation }: ScreenProps<'Signatures'>) {
  const { ready, signatures, rename, replaceImage, remove } = useSignatures();
  const snackbar = useSnackbar();
  const [adding, setAdding] = useState(false);
  const [active, setActive] = useState<Signature | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState<Signature | null>(null);
  const [cropping, setCropping] = useState<Signature | null>(null);

  // Writes the cropped PNG first; the signature only switches to it (and the old file is deleted)
  // once the new file exists.
  const applyCrop = async (s: Signature, crop: Rect) => {
    if (isFullCrop(crop)) {
      setCropping(null);
      return;
    }
    try {
      const png = await cropSignaturePng(s.uri, crop, true);
      await replaceImage(s.id, png);
      setCropping(null);
      snackbar.show({ message: `Cropped “${s.name}”` });
    } catch (e) {
      snackbar.show({ message: describeNativeError(e, 'The signature couldn’t be cropped.') });
    }
  };

  const exportPng = async (s: Signature, how: 'share' | 'save') => {
    try {
      if (how === 'share') {
        await shareSignaturePng(s.uri, s.name);
      } else {
        const r = await saveSignaturePng(s.uri, s.name);
        if (r.status === 'saved') {
          snackbar.show({ message: `Saved as ${r.displayName}` });
        }
      }
    } catch (e) {
      snackbar.show({ message: describeNativeError(e, 'That didn’t work. Try again.') });
    }
  };

  const renameName = renaming ? clampSignatureName(renaming.name) : '';

  return (
    <Screen
      header={
        <Header
          title="My signatures"
          onBack={() => navigation.goBack()}
          divider
          actions={
            signatures.length > 0 ? (
              <IconButton icon="plus" label="Add a signature" onPress={() => setAdding(true)} />
            ) : null
          }
        />
      }
    >
      {!ready ? (
        <View style={styles.center}>
          <ActivityIndicator color={paper.textSecondary} />
        </View>
      ) : signatures.length === 0 ? (
        <EmptyState
          icon="signature"
          title="No signatures yet"
          message="Sign on white paper, then scan it or pick a photo. The background is removed so you can place it on any PDF."
        >
          <Button
            label="Add a signature"
            icon="plus"
            onPress={() => setAdding(true)}
            style={styles.stretch}
          />
        </EmptyState>
      ) : (
        <FlatList
          data={signatures}
          keyExtractor={s => s.id}
          contentContainerStyle={styles.list}
          ListHeaderComponent={
            <Text variant="callout" color={paper.textSecondary}>
              Stored on this phone only. Tap a signature to rename, crop, export or delete it.
            </Text>
          }
          renderItem={({ item }) => (
            <Pressable
              onPress={() => setActive(item)}
              accessibilityRole="button"
              accessibilityLabel={`${item.name}. Options`}
              android_ripple={{ color: paper.ripple }}
              style={styles.row}
            >
              <SignatureImage uri={item.uri} label={item.name} style={styles.thumb} />
              <View style={styles.rowText}>
                <Text variant="bodyStrong" numberOfLines={1}>
                  {item.name}
                </Text>
                <Text variant="caption" color={paper.textSecondary}>
                  Added {formatDate(item.createdAt)}
                </Text>
              </View>
              <Icon name="more" color={paper.textSecondary} />
            </Pressable>
          )}
        />
      )}

      <AddSignatureSheet
        visible={adding}
        onClose={() => setAdding(false)}
        onCamera={() => navigation.navigate('SignatureCapture')}
        onPicked={uri => navigation.navigate('SignatureEditor', { sourceUri: uri })}
      />

      <BottomSheet visible={!!active} onClose={() => setActive(null)} title={active?.name}>
        {active ? (
          <SignatureImage uri={active.uri} label={active.name} style={styles.preview} />
        ) : null}
        <SheetAction
          icon="edit"
          label="Rename"
          onPress={() => {
            const s = active;
            setActive(null);
            if (s) {
              setRenaming({ id: s.id, name: s.name });
            }
          }}
        />
        <SheetAction
          icon="crop"
          label="Crop"
          onPress={() => {
            const s = active;
            setActive(null);
            if (s) {
              setCropping(s);
            }
          }}
        />
        <SheetAction
          icon="share"
          label="Share PNG"
          onPress={() => {
            const s = active;
            setActive(null);
            if (s) {
              exportPng(s, 'share');
            }
          }}
        />
        <SheetAction
          icon="download"
          label="Save PNG to folder…"
          onPress={() => {
            const s = active;
            setActive(null);
            if (s) {
              exportPng(s, 'save');
            }
          }}
        />
        <SheetAction
          icon="trash"
          label="Delete"
          destructive
          onPress={() => {
            setDeleting(active);
            setActive(null);
          }}
        />
      </BottomSheet>

      <BottomSheet visible={!!renaming} onClose={() => setRenaming(null)} title="Rename signature">
        <View style={styles.sheet}>
          <TextField
            label="Name"
            value={renaming?.name ?? ''}
            onChangeText={name => setRenaming(r => (r ? { ...r, name } : r))}
            autoFocus
            maxLength={80}
            error={renaming && !renameName ? 'Enter a name.' : undefined}
          />
          <Button
            label="Save name"
            disabled={!renameName}
            onPress={() => {
              if (renaming && renameName) {
                rename(renaming.id, renameName);
                setRenaming(null);
              }
            }}
          />
        </View>
      </BottomSheet>

      <SignatureCropSheet
        visible={!!cropping}
        uri={cropping?.uri ?? null}
        image={cropping ? { width: cropping.width, height: cropping.height } : null}
        initial={FULL_CROP}
        onCancel={() => setCropping(null)}
        onDone={crop => (cropping ? applyCrop(cropping, crop) : undefined)}
      />

      <Dialog
        visible={!!deleting}
        title="Delete this signature?"
        message="It is removed from this phone. PDFs you already signed keep it."
        confirmLabel="Delete"
        destructive
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          if (deleting) {
            remove(deleting.id);
            snackbar.show({ message: 'Signature deleted' });
          }
          setDeleting(null);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  stretch: { alignSelf: 'stretch' },
  list: { paddingVertical: space.lg, gap: space.md },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.sm,
    borderRadius: radius.lg,
    backgroundColor: paper.surface,
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: paper.border,
  },
  thumb: { width: 120, height: 64 },
  rowText: { flex: 1, gap: 2 },
  preview: {
    height: 120,
    marginHorizontal: layout.gutter,
    marginBottom: space.sm,
  },
  sheet: { paddingHorizontal: layout.gutter, gap: space.lg, paddingBottom: space.sm },
});
