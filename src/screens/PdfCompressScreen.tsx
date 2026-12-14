import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useCloud } from '../app/CloudProvider';
import { useLibrary } from '../app/LibraryProvider';
import { usePdfTools } from '../app/usePdfTools';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { Header } from '../components/Header';
import { Screen } from '../components/Screen';
import { SegmentedControl } from '../components/SegmentedControl';
import { useSnackbar } from '../components/Snackbar';
import { Text } from '../components/Text';
import {
  canSaveNewVersion,
  compressedTitle,
  compressionWorthwhile,
  compressSources,
  COMPRESS_LEVELS,
  estimatePdfBytes,
  toolEligibility,
  type CompressLevel,
} from '../domain/pdfTools';
import type { ScreenProps } from '../navigation/types';
import { describeNativeError } from '../services/imaging';
import type { ComposedPdf } from '../services/pdf';
import { paper, radius, space } from '../theme';
import { formatBytes } from '../utils/format';
import { ImagePagesNotice, NotEligible, ToolProgressOverlay } from './pdfToolsShared';

/** Compress: re-render at a lower resolution, compare sizes, then save a copy or replace. */
export function PdfCompressScreen({ navigation, route }: ScreenProps<'PdfCompress'>) {
  const library = useLibrary();
  const cloud = useCloud();
  const snackbar = useSnackbar();
  const tools = usePdfTools();
  const doc = library.get(route.params.id);
  const [level, setLevel] = useState<CompressLevel>('balanced');
  const [result, setResult] = useState<ComposedPdf | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);

  // A result that isn't saved is deleted when it's replaced or the screen closes.
  const staged = useRef<ComposedPdf | null>(null);
  staged.current = result;
  const { discard } = tools;
  useEffect(
    () => () => {
      if (staged.current) {
        discard([staged.current]);
      }
    },
    [discard],
  );

  if (!doc || toolEligibility(doc) !== 'ok') {
    return (
      <Screen header={<Header title="Compress" onBack={() => navigation.goBack()} />}>
        <NotEligible doc={doc} />
      </Screen>
    );
  }

  const opts = COMPRESS_LEVELS[level];
  const estimate = estimatePdfBytes(doc.pageCount, opts);
  const worthwhile = compressionWorthwhile(doc.byteSize, estimate);
  const replaceable = canSaveNewVersion(doc, cloud.outbox);
  const inCloud = !!doc.remoteId && !!cloud.connection;
  const smaller = result ? result.byteSize < doc.byteSize : false;
  const saved = result ? Math.round((1 - result.byteSize / doc.byteSize) * 100) : 0;

  const changeLevel = (l: CompressLevel) => {
    if (result) {
      discard([result]);
      setResult(null);
    }
    setLevel(l);
  };

  const compress = async () => {
    setError(null);
    try {
      const out = await tools.run(
        'Compressing…',
        [compressSources(doc.fileUri!, doc.pageCount)],
        opts,
      );
      if (out) {
        setResult(out[0]!);
      }
    } catch (e) {
      setError(describeNativeError(e, 'The PDF couldn’t be compressed.'));
    }
  };

  const save = async (mode: 'copy' | 'replace') => {
    if (!result) {
      return;
    }
    setSaving(true);
    const pdf = result;
    staged.current = null; // ownership passes to the save (it deletes the staged file)
    setResult(null);
    try {
      if (mode === 'replace') {
        await tools.replace(doc, pdf);
        navigation.goBack();
        snackbar.show({ message: `Compressed to ${formatBytes(pdf.byteSize)}` });
      } else {
        const name = compressedTitle(doc.title);
        const id = await tools.saveNew(pdf, name);
        navigation.replace('DocumentDetail', { id });
        snackbar.show({ message: `Saved “${name}” (${formatBytes(pdf.byteSize)})` });
      }
    } catch (e) {
      setError(describeNativeError(e, 'The compressed PDF couldn’t be saved.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen
      scroll
      header={
        <Header title="Compress" subtitle={doc.title} onBack={() => navigation.goBack()} divider />
      }
      footer={
        result ? (
          <View style={styles.footer}>
            <View style={styles.row}>
              <Button
                label="Save as copy"
                variant={smaller ? 'secondary' : 'ghost'}
                disabled={saving}
                onPress={() => save('copy')}
                style={styles.flex}
              />
              <Button
                label="Replace original"
                disabled={!smaller || !replaceable.ok || saving}
                onPress={() => setConfirm(true)}
                style={styles.flex}
              />
            </View>
            <Button
              label="Discard"
              variant="ghost"
              size="sm"
              style={styles.tap44}
              disabled={saving}
              onPress={() => {
                discard([result]);
                setResult(null);
              }}
            />
          </View>
        ) : (
          <Button label="Compress" icon="compress" size="lg" onPress={compress} />
        )
      }
    >
      <View style={styles.body}>
        <ImagePagesNotice />
        <SegmentedControl
          label="Compression level"
          options={(Object.keys(COMPRESS_LEVELS) as CompressLevel[])
            .reverse()
            .map(l => ({ value: l, label: COMPRESS_LEVELS[l].label }))}
          value={level}
          onChange={changeLevel}
        />
        <Text variant="callout" color={paper.textSecondary}>
          {level === 'smaller'
            ? 'Smallest files. Fine print may look softer.'
            : 'Good balance of size and sharpness.'}
        </Text>

        <View
          style={styles.card}
          accessible
          accessibilityLabel={
            result
              ? `Original ${formatBytes(doc.byteSize)}, compressed ${formatBytes(result.byteSize)}`
              : `Original ${formatBytes(doc.byteSize)}, about ${formatBytes(
                  estimate,
                )} after compressing`
          }
        >
          <Text variant="overline" color={paper.textSecondary}>
            {result ? 'Result' : 'Estimate'}
          </Text>
          <Text variant="headline" tabular>
            Original {formatBytes(doc.byteSize)} →{' '}
            {result ? formatBytes(result.byteSize) : `about ${formatBytes(estimate)}`}
          </Text>
          {result && smaller ? (
            <Text variant="callout" color={paper.success}>
              {saved}% smaller
            </Text>
          ) : null}
        </View>

        {!result && !worthwhile ? (
          <Banner
            tone="info"
            message="This PDF is already small; compressing may not make it much smaller."
          />
        ) : null}
        {result && !smaller ? (
          <Banner
            tone="warning"
            message="The compressed PDF isn’t smaller than the original. Keep the original, or try Smaller."
          />
        ) : null}
        {result && smaller && !replaceable.ok ? (
          <Banner tone="warning" message={replaceable.reason} />
        ) : null}
        {error ? <Banner tone="danger" message={error} /> : null}
      </View>

      <Dialog
        visible={confirm}
        title="Replace the original?"
        message={
          inCloud
            ? 'The compressed PDF becomes the new version and syncs to your other devices. Earlier versions stay in your workspace history.'
            : 'The PDF on this phone is replaced by the compressed one. To keep the original, use Save as copy.'
        }
        confirmLabel="Replace"
        onCancel={() => setConfirm(false)}
        onConfirm={() => {
          setConfirm(false);
          save('replace');
        }}
      />
      <ToolProgressOverlay progress={tools.progress} onCancel={tools.cancel} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  tap44: { height: 44 },
  flex: { flex: 1 },
  body: { gap: space.lg, paddingTop: space.lg },
  footer: { gap: space.xs },
  row: { flexDirection: 'row', gap: space.md },
  card: {
    gap: space.xs,
    padding: space.lg,
    borderRadius: radius.md,
    backgroundColor: paper.surface,
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: paper.border,
  },
});
