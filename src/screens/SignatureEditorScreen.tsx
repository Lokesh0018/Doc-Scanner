import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useSignatures } from '../app/useSignatures';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { Header } from '../components/Header';
import { Screen } from '../components/Screen';
import { SegmentedControl } from '../components/SegmentedControl';
import { SignatureImage } from '../components/SignatureImage';
import { Slider } from '../components/Slider';
import { useSnackbar } from '../components/Snackbar';
import { Text } from '../components/Text';
import { TextField } from '../components/TextField';
import {
  clampSensitivity,
  clampSignatureName,
  DEFAULT_SENSITIVITY,
  INK_COLORS,
  nextSignatureName,
  SENSITIVITY_STEP,
  type InkChoice,
} from '../domain/signatures';
import type { ScreenProps } from '../navigation/types';
import { describeNativeError, type ImageFile } from '../services/imaging';
import { deleteStagedFile } from '../services/pdf';
import { importImage } from '../services/platform';
import {
  extractSignature,
  isNoInkError,
  saveSignaturePng,
  shareSignaturePng,
} from '../services/signature';
import { paper, space } from '../theme';

/**
 * Background removal preview: re-runs the native extraction when the sensitivity or ink colour
 * changes (previews live in the share cache), then saves the final PNG to signature storage.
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
  const [preview, setPreview] = useState<ImageFile | null>(null);
  const [working, setWorking] = useState(true);
  const [noInk, setNoInk] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState<'share' | 'save' | null>(null);

  // Files to clean up when leaving: the current preview, and the source when it is ours.
  const files = useRef({ preview: null as string | null, source: null as string | null });
  useEffect(() => {
    const f = files.current;
    return () => {
      if (f.preview) {
        deleteStagedFile(f.preview);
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
        setPreview(png);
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

  const finalName = clampSignatureName(name ?? '') || nextSignatureName(signatures);
  const usable = !!preview && !noInk && !error;

  const save = async () => {
    if (!source || !usable) {
      return;
    }
    setSaving(true);
    try {
      const png = await extractSignature(source, {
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
              disabled={!usable || working}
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
              disabled={!usable || working}
              loading={exporting === 'save'}
              onPress={() => exportPng('save')}
              style={styles.flex}
            />
          </View>
          <Button
            label="Save signature"
            icon="check"
            size="lg"
            disabled={!usable || working}
            loading={saving}
            onPress={save}
          />
        </View>
      }
    >
      <View style={styles.body}>
        <View style={styles.previewBox}>
          {preview ? (
            <SignatureImage
              uri={preview.uri}
              label="Signature with background removed"
              style={StyleSheet.absoluteFill}
              inset={16}
            />
          ) : null}
          {working ? (
            <View style={styles.busy} accessibilityLabel="Removing background" accessible>
              <ActivityIndicator color={paper.accent} />
            </View>
          ) : null}
        </View>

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
