import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useSignatures } from '../app/useSignatures';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { Header } from '../components/Header';
import { Screen } from '../components/Screen';
import { SegmentedControl } from '../components/SegmentedControl';
import { SignatureCropSheet } from '../components/SignatureCropSheet';
import { SignatureImage } from '../components/SignatureImage';
import { Slider } from '../components/Slider';
import { useSnackbar } from '../components/Snackbar';
import { Text } from '../components/Text';
import { TextField } from '../components/TextField';
import {
  clampSensitivity,
  clampSignatureName,
  cropFromSource,
  cropMinSize,
  cropToSource,
  DEFAULT_SENSITIVITY,
  FULL_CROP,
  INK_COLORS,
  isFullCrop,
  nextSignatureName,
  SENSITIVITY_STEP,
  type InkChoice,
  type Rect,
} from '../domain/signatures';
import type { ScreenProps } from '../navigation/types';
import { describeNativeError, type ImageFile } from '../services/imaging';
import { deleteStagedFile } from '../services/pdf';
import { importImage } from '../services/platform';
import {
  cropSignaturePng,
  extractSignature,
  isNoInkError,
  saveSignaturePng,
  shareSignaturePng,
  type SignatureResult,
} from '../services/signature';
import { paper, space } from '../theme';

/**
 * Background removal preview: re-runs the native extraction when the sensitivity or ink colour
 * changes (previews live in the share cache), then saves the final PNG to signature storage.
 *
 * Optional crop: kept in fractions of the SOURCE photo (`srcCrop`), not of the extraction, because
 * each extraction auto-crops to the ink and its box moves with the sensitivity. After every
 * extraction the crop is mapped into that extraction (overlap with its ink box) and applied with
 * the native `cropPng`; when it no longer overlaps, it is reset with a notice.
 */
export function SignatureEditorScreen({ navigation, route }: ScreenProps<'SignatureEditor'>) {
  const { sourceUri, deleteSource } = route.params;
  const { signatures, add } = useSignatures();
  const snackbar = useSnackbar();
  const [source, setSource] = useState<string | null>(
    sourceUri.startsWith('file://') ? sourceUri : null,
  );
  const [ink, setInk] = useState<InkChoice>('black');
  const [sensitivity, setSensitivity] = useState(DEFAULT_SENSITIVITY);
  /** Latest uncropped extraction (share cache). */
  const [full, setFull] = useState<SignatureResult | null>(null);
  /** What is shown, shared and saved: `full`, or a crop of it (`crop` in fractions of `full`). */
  const [shown, setShown] = useState<{ png: ImageFile; crop: Rect | null } | null>(null);
  /** User crop in fractions of the source photo; null = no crop. */
  const [srcCrop, setSrcCrop] = useState<Rect | null>(null);
  const [cropOpen, setCropOpen] = useState(false);
  const [cropReset, setCropReset] = useState(false);
  const [cropping, setCropping] = useState(false);
  const [working, setWorking] = useState(true);
  const [noInk, setNoInk] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState<'share' | 'save' | null>(null);

  // Files to clean up when leaving: the current preview (and its crop), and the source when ours.
  const files = useRef({
    preview: null as string | null,
    cropped: null as string | null,
    source: null as string | null,
  });
  useEffect(() => {
    const f = files.current;
    return () => {
      if (f.preview) {
        deleteStagedFile(f.preview);
      }
      if (f.cropped) {
        deleteStagedFile(f.cropped);
      }
      if (f.source) {
        deleteStagedFile(f.source);
      }
    };
  }, []);

  // Picked photos (content://) are copied into app storage first: the grant may not last.
  useEffect(() => {
    if (deleteSource && sourceUri.startsWith('file://')) {
      files.current.source = sourceUri;
    }
    if (sourceUri.startsWith('file://')) {
      return;
    }
    let alive = true;
    importImage(sourceUri)
      .then(copy => {
        files.current.source = copy;
        if (alive) {
          setSource(copy);
        } else {
          deleteStagedFile(copy);
        }
      })
      .catch(e => {
        if (alive) {
          setWorking(false);
          setError(describeNativeError(e, 'This photo couldn’t be opened.'));
        }
      });
    return () => {
      alive = false;
    };
  }, [sourceUri, deleteSource]);

  // Re-run extraction for the preview; stale results are deleted, never shown.
  useEffect(() => {
    if (!source) {
      return;
    }
    let alive = true;
    setWorking(true);
    extractSignature(source, {
      inkColor: INK_COLORS[ink].value,
      sensitivity,
      persist: false,
    })
      .then(png => {
        if (!alive) {
          deleteStagedFile(png.uri);
          return;
        }
        const old = files.current.preview;
        files.current.preview = png.uri;
        if (old) {
          deleteStagedFile(old);
        }
        setFull(png);
        setNoInk(false);
        setError(null);
      })
      .catch(e => {
        if (!alive) {
          return;
        }
        setNoInk(isNoInkError(e));
        setError(
          isNoInkError(e) ? null : describeNativeError(e, 'The background couldn’t be removed.'),
        );
      })
      .finally(() => alive && setWorking(false));
    return () => {
      alive = false;
    };
  }, [source, ink, sensitivity]);

  // Apply the user's crop to the latest extraction (see the note at the top).
  useEffect(() => {
    if (!full) {
      return;
    }
    const crop = srcCrop
      ? cropFromSource(srcCrop, full, cropMinSize(full.width, full.height))
      : null;
    if (srcCrop && !crop) {
      // The new ink box no longer overlaps the crop: drop it (this effect re-runs uncropped).
      setSrcCrop(null);
      setCropReset(true);
      return;
    }
    const dropCropped = () => {
      const old = files.current.cropped;
      files.current.cropped = null;
      if (old) {
        deleteStagedFile(old);
      }
    };
    if (!crop || isFullCrop(crop)) {
      setShown({ png: full, crop: null });
      setCropping(false);
      dropCropped();
      return;
    }
    let alive = true;
    setCropping(true);
    cropSignaturePng(full.uri, crop, false)
      .then(png => {
        if (!alive) {
          deleteStagedFile(png.uri);
          return;
        }
        dropCropped();
        files.current.cropped = png.uri;
        setShown({ png, crop });
        setError(null);
      })
      .catch(e => {
        if (alive) {
          setError(describeNativeError(e, 'The signature couldn’t be cropped.'));
        }
      })
      .finally(() => alive && setCropping(false));
    return () => {
      alive = false;
    };
  }, [full, srcCrop]);

  const finalName = clampSignatureName(name ?? '') || nextSignatureName(signatures);
  const usable = !!shown && !noInk && !error;
  const busy = working || cropping;

  const save = async () => {
    if (!source || !usable || !shown) {
      return;
    }
    setSaving(true);
    try {
      // A crop is cut from the current preview extraction (same settings) straight into storage.
      const png =
        shown.crop && full
          ? await cropSignaturePng(full.uri, shown.crop, true)
          : await extractSignature(source, {
              inkColor: INK_COLORS[ink].value,
              sensitivity,
              persist: true,
            });
      await add(png, finalName);
      navigation.goBack();
      snackbar.show({ message: `Saved “${finalName}”` });
    } catch (e) {
      setError(describeNativeError(e, 'The signature couldn’t be saved.'));
    } finally {
      setSaving(false);
    }
  };

  const exportPng = async (how: 'share' | 'save') => {
    const preview = shown?.png;
    if (!preview) {
      return;
    }
    setExporting(how);
    try {
      if (how === 'share') {
        await shareSignaturePng(preview.uri, finalName);
      } else {
        const r = await saveSignaturePng(preview.uri, finalName);
        if (r.status === 'saved') {
          snackbar.show({ message: `Saved as ${r.displayName}` });
        }
      }
    } catch (e) {
      snackbar.show({ message: describeNativeError(e, 'That didn’t work. Try again.') });
    } finally {
      setExporting(null);
    }
  };

  return (
    <Screen
      scroll
      header={<Header title="Remove background" onBack={() => navigation.goBack()} divider />}
      footer={
        <View style={styles.footer}>
          <View style={styles.row}>
            <Button
              label="Share PNG"
              icon="share"
              variant="secondary"
              size="md"
              disabled={!usable || busy}
              loading={exporting === 'share'}
              onPress={() => exportPng('share')}
              style={styles.flex}
            />
            <Button
              label="Save PNG…"
              icon="download"
              variant="secondary"
              size="md"
              accessibilityHint="Saves the PNG to a folder you choose"
              disabled={!usable || busy}
              loading={exporting === 'save'}
              onPress={() => exportPng('save')}
              style={styles.flex}
            />
          </View>
          <Button
            label="Save signature"
            icon="check"
            size="lg"
            disabled={!usable || busy}
            loading={saving}
            onPress={save}
          />
        </View>
      }
    >
      <View style={styles.body}>
        <View style={styles.previewBox}>
          {shown ? (
            <SignatureImage
              uri={shown.png.uri}
              label={
                shown.crop
                  ? 'Cropped signature with background removed'
                  : 'Signature with background removed'
              }
              style={StyleSheet.absoluteFill}
              inset={16}
            />
          ) : null}
          {busy ? (
            <View style={styles.busy} accessibilityLabel="Removing background" accessible>
              <ActivityIndicator color={paper.accent} />
            </View>
          ) : null}
        </View>

        <Button
          label={shown?.crop ? 'Edit crop' : 'Crop'}
          icon="crop"
          variant="secondary"
          size="md"
          accessibilityHint="Trim the signature to a rectangle"
          disabled={!usable || busy || !full}
          onPress={() => {
            setCropReset(false);
            setCropOpen(true);
          }}
        />

        {cropReset ? (
          <Banner
            tone="info"
            message="Your crop was reset: the signature area changed with the new sensitivity. Crop again if needed."
          />
        ) : null}
        {noInk ? (
          <Banner
            tone="warning"
            title="No signature found"
            message="Raise the sensitivity, or retake the photo with the signature filling the frame on white paper."
          />
        ) : null}
        {error ? <Banner tone="danger" message={error} /> : null}

        <Slider
          label="Sensitivity"
          value={sensitivity}
          step={SENSITIVITY_STEP}
          ends={['Cleaner', 'Fainter strokes']}
          disabled={!source}
          onCommit={v => setSensitivity(clampSensitivity(v))}
        />
        <SegmentedControl
          label="Ink colour"
          options={(Object.keys(INK_COLORS) as InkChoice[]).map(k => ({
            value: k,
            label: INK_COLORS[k].label,
          }))}
          value={ink}
          onChange={setInk}
        />
        <TextField
          label="Name"
          value={name ?? finalName}
          onChangeText={setName}
          maxLength={80}
          returnKeyType="done"
        />
        <Text variant="caption" color={paper.textSecondary}>
          Saved as a transparent PNG on this phone only.
        </Text>
      </View>

      <SignatureCropSheet
        visible={cropOpen}
        uri={full?.uri ?? null}
        image={full ? { width: full.width, height: full.height } : null}
        initial={shown?.crop ?? FULL_CROP}
        onCancel={() => setCropOpen(false)}
        onDone={crop => {
          setCropOpen(false);
          setSrcCrop(full && !isFullCrop(crop) ? cropToSource(crop, full) : null);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  body: { gap: space.lg, paddingTop: space.lg },
  footer: { gap: space.sm },
  row: { flexDirection: 'row', gap: space.md },
  previewBox: { height: 200, alignItems: 'center', justifyContent: 'center' },
  busy: {
    position: 'absolute',
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.55)',
  },
});
