import React, { useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useCloud } from '../app/CloudProvider';
import { useLibrary } from '../app/LibraryProvider';
import { useSession } from '../app/SessionProvider';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { Header } from '../components/Header';
import { Icon } from '../components/Icon';
import { ProgressOverlay } from '../components/ProgressOverlay';
import { Screen } from '../components/Screen';
import { Text } from '../components/Text';
import { TextField } from '../components/TextField';
import { validateFileName } from '../domain/session';
import { HOME_ROUTE, type ScreenProps } from '../navigation/types';
import { describeNativeError } from '../services/imaging';
import { PdfCancelledError, type ComposeJob } from '../services/pdf';
import { addToLibrary, saveDocument } from '../services/platform';
import { layout, paper, radius, space } from '../theme';
import { newId } from '../utils/format';
import { PageSetupForm } from './PdfPreviewScreen';

type Phase =
  | { kind: 'idle' }
  | { kind: 'building'; done: number; total: number }
  | { kind: 'working'; step: 'library' | 'folder' }
  | { kind: 'error'; message: string };

export function ExportScreen({ navigation }: ScreenProps<'Export'>) {
  const { session, layout: pdfLayout, setLayout, buildPdf } = useSession();
  const library = useLibrary();
  const cloud = useCloud();
  const [name, setName] = useState(session?.title ?? '');
  const [toLibrary, setToLibrary] = useState(true);
  const [toFolder, setToFolder] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const jobRef = useRef<ComposeJob | null>(null);
  const check = validateFileName(name);
  const canSave = check.ok && (toLibrary || toFolder);

  const save = async () => {
    if (!check.ok || !canSave) {
      return;
    }
    try {
      const job = buildPdf(); // reuses the preview's PDF when nothing changed
      jobRef.current = job;
      setPhase({ kind: 'building', done: 0, total: 0 });
      const unsubscribe = job.onProgress(p => setPhase({ kind: 'building', ...p }));
      let pdf;
      try {
        pdf = await job.promise;
      } finally {
        unsubscribe();
      }

      let docId: string | undefined;
      if (toLibrary) {
        setPhase({ kind: 'working', step: 'library' });
        const fileUri = await addToLibrary(pdf.uri);
        const now = Date.now();
        docId = newId();
        library.add({
          id: docId,
          title: check.value,
          kind: 'pdf',
          mimeType: 'application/pdf',
          fileUri,
          pageCount: pdf.pageCount,
          byteSize: pdf.byteSize,
          createdAt: now,
          updatedAt: now,
          sync: 'local',
        });
        // Connected: upload to the shared workspace in the background (resumes when online).
        cloud.queueUpload(docId);
      }

      let folder: 'saved' | 'cancelled' | 'none' = 'none';
      let displayName = `${check.value}.pdf`;
      if (toFolder) {
        setPhase({ kind: 'working', step: 'folder' });
        const r = await saveDocument(pdf.uri, check.value);
        if (r.status === 'saved') {
          folder = 'saved';
          displayName = r.displayName;
        } else if (!toLibrary) {
          setPhase({ kind: 'idle' }); // nothing saved anywhere: not an error, not a success
          return;
        } else {
          folder = 'cancelled';
        }
      }

      setPhase({ kind: 'idle' });
      navigation.reset({
        index: 1,
        routes: [
          HOME_ROUTE,
          {
            name: 'ExportSuccess',
            params: {
              docId,
              displayName,
              pageCount: pdf.pageCount,
              byteSize: pdf.byteSize,
              folder,
            },
          },
        ],
      });
    } catch (e) {
      if (e instanceof PdfCancelledError) {
        setPhase({ kind: 'idle' });
        return;
      }
      setPhase({ kind: 'error', message: describeNativeError(e, 'The PDF couldn’t be saved.') });
    }
  };

  const working = phase.kind === 'working' || phase.kind === 'building';
  const overlayTitle =
    phase.kind === 'working'
      ? phase.step === 'library'
        ? 'Saving in My Doc Scanner…'
        : 'Saving to folder…'
      : 'Building PDF…';

  return (
    <Screen
      scroll
      header={
        <Header
          title="Save PDF"
          onBack={() => navigation.goBack()}
          backIcon="close"
          backLabel="Close"
        />
      }
      footer={
        <Button
          label="Save PDF"
          icon="download"
          size="lg"
          disabled={!canSave}
          loading={working}
          onPress={save}
          testID="export-save"
        />
      }
    >
      <View style={styles.body}>
        {phase.kind === 'error' ? (
          <Banner
            tone="danger"
            title="Not saved"
            message={phase.message}
            actionLabel="Try again"
            onAction={save}
          />
        ) : null}
        <TextField
          label="File name"
          value={name}
          onChangeText={setName}
          suffix=".pdf"
          autoCapitalize="sentences"
          autoCorrect={false}
          returnKeyType="done"
          error={check.ok ? undefined : check.reason}
          testID="export-filename"
        />

        <View style={styles.group}>
          <Text variant="overline" color={paper.textSecondary}>
            Save to
          </Text>
          <Check
            checked={toLibrary}
            onToggle={() => setToLibrary(v => !v)}
            title="Keep in My Doc Scanner"
            subtitle={
              cloud.connection
                ? 'Also uploads to your workspace, so it appears on your laptop.'
                : 'Open, share or re-save it any time from Documents.'
            }
          />
          <Check
            checked={toFolder}
            onToggle={() => setToFolder(v => !v)}
            title="Also save a copy to a folder"
            subtitle="Choose any folder in the next step (Downloads, Drive, SD card…)."
          />
          {!toLibrary && !toFolder ? (
            <Text variant="caption" color={paper.danger}>
              Choose at least one place to save.
            </Text>
          ) : null}
        </View>

        <View style={styles.setup}>
          <PageSetupForm value={pdfLayout} onChange={setLayout} />
        </View>
      </View>
      <ProgressOverlay
        visible={working}
        title={overlayTitle}
        detail={
          phase.kind === 'building' && phase.total > 0
            ? `Page ${Math.min(phase.done + 1, phase.total)} of ${phase.total}`
            : undefined
        }
        progress={
          phase.kind === 'building' && phase.total > 0 ? phase.done / phase.total : undefined
        }
        onCancel={phase.kind === 'building' ? () => jobRef.current?.cancel() : undefined}
      />
    </Screen>
  );
}

function Check({
  checked,
  onToggle,
  title,
  subtitle,
}: {
  checked: boolean;
  onToggle: () => void;
  title: string;
  subtitle: string;
}) {
  return (
    <Pressable
      onPress={onToggle}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={title}
      accessibilityHint={subtitle}
      android_ripple={{ color: paper.ripple }}
      style={styles.check}
    >
      <View style={[styles.box, checked && styles.boxOn]}>
        {checked ? <Icon name="check" size={16} color={paper.onAccent} strokeWidth={2.5} /> : null}
      </View>
      <View style={styles.flex}>
        <Text variant="bodyStrong">{title}</Text>
        <Text variant="callout" color={paper.textSecondary}>
          {subtitle}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  body: { gap: space.xxl, paddingTop: space.lg },
  group: { gap: space.sm },
  check: {
    flexDirection: 'row',
    gap: space.md,
    alignItems: 'flex-start',
    minHeight: 56,
    padding: space.md,
    borderRadius: radius.lg,
    backgroundColor: paper.surface,
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: paper.border,
  },
  box: {
    width: 22,
    height: 22,
    marginTop: 1,
    borderRadius: radius.sm,
    borderWidth: 2,
    borderColor: paper.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxOn: { backgroundColor: paper.accent, borderColor: paper.accent },
  setup: { marginHorizontal: -layout.gutter },
});
