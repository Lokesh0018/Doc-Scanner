import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { useSession } from '../app/SessionProvider';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { CropEditor } from '../components/CropEditor';
import { EmptyState } from '../components/EmptyState';
import { Header } from '../components/Header';
import { Icon, type IconName } from '../components/Icon';
import { Screen } from '../components/Screen';
import { Text } from '../components/Text';
import { fullQuad, quadProblem, scaleQuad, type Box } from '../domain/geometry';
import type { Quad } from '../domain/types';
import type { ScreenProps } from '../navigation/types';
import {
  createPreview,
  describeNativeError,
  detectDocument,
  warpPerspective,
  type ImageFile,
} from '../services/imaging';
import { immersive, space } from '../theme';

/** Detection results below this confidence are treated as "not found" (never silently cropped). */
const MIN_CONFIDENCE = 0.5;
const PREVIEW_EDGE = 1600;

type Status = 'loading' | 'detected' | 'low' | 'edited' | 'error';

const isFull = (q: Quad, b: Box) => {
  const f = fullQuad(b);
  const eps = Math.max(b.width, b.height) * 0.002;
  return (['topLeft', 'topRight', 'bottomRight', 'bottomLeft'] as const).every(
    k => Math.abs(q[k].x - f[k].x) < eps && Math.abs(q[k].y - f[k].y) < eps,
  );
};

export function CropScreen({ navigation, route }: ScreenProps<'Crop'>) {
  const { session, dispatch } = useSession();
  const { pageIds, index } = route.params;
  const page = session?.pages.find(p => p.id === pageIds[index]);
  const total = pageIds.length;

  const [preview, setPreview] = useState<ImageFile | null>(null);
  const [quad, setQuad] = useState<Quad | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const [detecting, setDetecting] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );

  const pageId = page?.id;
  const sourceUri = page?.sourceUri;
  const sourceW = page?.width ?? 0;

  /** Runs OpenCV detection on the source and maps the result into preview space. */
  const runDetection = useCallback(
    async (pv: ImageFile) => {
      if (!sourceUri) {
        return;
      }
      setDetecting(true);
      try {
        const d = await detectDocument(sourceUri);
        if (!alive.current) {
          return;
        }
        const f = pv.width / sourceW;
        if (d.quad && d.confidence >= MIN_CONFIDENCE) {
          setQuad(scaleQuad(d.quad, f));
          setStatus('detected');
        } else {
          setQuad(fullQuad(pv));
          setStatus('low');
        }
      } catch {
        if (alive.current) {
          setQuad(fullQuad(pv));
          setStatus('low');
        }
      } finally {
        if (alive.current) {
          setDetecting(false);
        }
      }
    },
    [sourceUri, sourceW],
  );

  useEffect(() => {
    if (!pageId || !sourceUri) {
      return;
    }
    setStatus('loading');
    setError(null);
    setQuad(null);
    setPreview(null);
    createPreview(sourceUri, PREVIEW_EDGE)
      .then(pv => {
        if (!alive.current) {
          return;
        }
        setPreview(pv);
        const existing = session?.pages.find(p => p.id === pageId)?.corners;
        if (existing) {
          // Re-editing: start from the user's previous corners.
          setQuad(scaleQuad(existing, pv.width / sourceW));
          setStatus('edited');
        } else {
          runDetection(pv);
        }
      })
      .catch(e => {
        if (alive.current) {
          setStatus('error');
          setError(describeNativeError(e, 'This photo couldn’t be opened.'));
        }
      });
    // Only when the page changes; corners are read once as the starting point.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageId, sourceUri]);

  const problem = quad && preview ? quadProblem(quad, preview) : null;

  const goNext = () => navigation.replace('Enhance', { pageIds, index });

  const apply = async () => {
    if (!page || !quad || !preview || problem) {
      return;
    }
    setApplying(true);
    try {
      const sourceQuad = scaleQuad(quad, page.width / preview.width);
      // "Full image" needs no warp: the original (app-private copy) is the master.
      const cropped = isFull(quad, preview)
        ? page.sourceUri
        : (await warpPerspective(page.sourceUri, sourceQuad)).uri;
      dispatch({
        type: 'page/applyCrop',
        pageId: page.id,
        corners: sourceQuad,
        croppedUri: cropped,
      });
      goNext();
    } catch (e) {
      setError(
        describeNativeError(
          e,
          'The page couldn’t be straightened. Adjust the corners and try again.',
        ),
      );
    } finally {
      if (alive.current) {
        setApplying(false);
      }
    }
  };

  if (!page) {
    return (
      <Screen
        tone="immersive"
        header={<Header tone="immersive" onBack={() => navigation.goBack()} />}
      >
        <EmptyState
          tone="immersive"
          icon="alert"
          title="Page not found"
          message="This page was removed from the scan."
        />
      </Screen>
    );
  }

  const caption =
    problem === 'crossed'
      ? 'Corners cross each other — drag them to the page corners.'
      : problem === 'tooSmall'
      ? 'The selected area is too small.'
      : status === 'detected'
      ? 'Edges detected — adjust if needed.'
      : status === 'edited'
      ? 'Drag the corners to the page edges.'
      : null;

  return (
    <Screen
      tone="immersive"
      bleed
      header={
        <Header
          tone="immersive"
          title={total > 1 ? `Page ${index + 1} of ${total}` : 'Adjust edges'}
          onBack={() => navigation.goBack()}
        />
      }
      footer={
        <View style={styles.footer}>
          <View style={styles.tools}>
            <Tool
              icon="wand"
              label="Auto"
              disabled={!preview || detecting || applying}
              onPress={() => preview && runDetection(preview)}
            />
            <Tool
              icon="crop"
              label="Full image"
              disabled={!preview || applying}
              onPress={() => {
                if (preview) {
                  setQuad(fullQuad(preview));
                  setStatus('edited');
                }
              }}
            />
          </View>
          <Button
            label="Apply"
            size="lg"
            onPress={apply}
            disabled={!quad || !!problem || detecting}
            loading={applying}
            testID="crop-apply"
          />
        </View>
      }
    >
      <View style={styles.canvas}>
        {preview && quad ? (
          <CropEditor
            uri={preview.uri}
            image={preview}
            quad={quad}
            invalid={!!problem}
            onChange={q => {
              setQuad(q);
              setStatus('edited');
            }}
          />
        ) : status === 'error' ? (
          <EmptyState
            tone="immersive"
            icon="alert"
            title="Can’t open this photo"
            message={error ?? ''}
          >
            <Button
              label="Skip to next step"
              variant="immersive"
              onPress={goNext}
              style={styles.stretch}
            />
          </EmptyState>
        ) : (
          <View style={styles.loading}>
            <ActivityIndicator color={immersive.textSecondary} />
            <Text variant="callout" color={immersive.textSecondary}>
              Finding edges…
            </Text>
          </View>
        )}
        {detecting && preview ? (
          <View style={styles.detectingPill} pointerEvents="none">
            <ActivityIndicator size="small" color={immersive.text} />
            <Text variant="caption" color={immersive.text}>
              Finding edges…
            </Text>
          </View>
        ) : null}
      </View>

      <View style={styles.notes}>
        {status === 'low' && !problem ? (
          <Banner
            tone="warning"
            title="Couldn’t find the page edges reliably"
            message="Drag the corners to the page, or keep the full image."
          />
        ) : caption ? (
          <Text
            variant="callout"
            color={problem ? immersive.detectWarn : immersive.textSecondary}
            align="center"
          >
            {caption}
          </Text>
        ) : null}
        {error && status !== 'error' ? <Banner tone="danger" message={error} /> : null}
      </View>
    </Screen>
  );
}

function Tool({
  icon,
  label,
  onPress,
  disabled,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      android_ripple={{ color: immersive.ripple, borderless: true }}
      style={[styles.tool, disabled && styles.disabled]}
    >
      <Icon name={icon} color={immersive.text} />
      <Text variant="caption" color={immersive.text}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  canvas: { flex: 1, margin: space.lg },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md },
  detectingPill: {
    position: 'absolute',
    top: space.sm,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: 999,
    backgroundColor: 'rgba(5,14,28,0.75)',
  },
  notes: { paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.sm, minHeight: 28 },
  footer: { paddingHorizontal: space.xl, gap: space.md },
  tools: { flexDirection: 'row', justifyContent: 'center', gap: space.xxxl },
  tool: { minWidth: 72, minHeight: 56, alignItems: 'center', justifyContent: 'center', gap: 2 },
  disabled: { opacity: 0.4 },
  stretch: { alignSelf: 'stretch' },
});
