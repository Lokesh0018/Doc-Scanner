import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Image, PanResponder, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { fitContain, type Box } from '../domain/geometry';
import {
  clampCrop,
  cropInsets,
  cropMinSize,
  dragCrop,
  FULL_CROP,
  isFullCrop,
  stepCropEdge,
  type CropEdge,
  type CropHandle,
  type CropMin,
  type Rect,
} from '../domain/signatures';
import { layout, paper, radius, space } from '../theme';
import { BottomSheet } from './BottomSheet';
import { Button } from './Button';
import { IconButton } from './IconButton';
import { Checkerboard } from './SignatureImage';
import { Text } from './Text';

const PAD = 22; // room around the image so edge handles stay grabbable
const CORNER_TOUCH = 44;
const EDGE_TOUCH = 36;
const CORNER_MARK = 18;
const DIM = 'rgba(7,26,53,0.55)';
const LINE = paper.accent;

const CORNERS: CropHandle[] = ['tl', 'tr', 'br', 'bl'];
const EDGES: CropHandle[] = ['top', 'right', 'bottom', 'left'];
const EDGE_NAMES: Record<CropEdge, string> = {
  left: 'Left',
  top: 'Top',
  right: 'Right',
  bottom: 'Bottom',
};

type CropperProps = {
  uri: string;
  image: Box;
  rect: Rect;
  min: CropMin;
  onChange: (r: Rect) => void;
};

/**
 * Rectangular crop box over a transparent PNG on a checkerboard: four corner handles, four edge
 * handles and the box itself (move). All maths in image fractions (domain/signatures).
 */
export function SignatureCropper({ uri, image, rect, min, onChange }: CropperProps) {
  const [view, setView] = useState<Box | null>(null);
  const fitted = useMemo(() => {
    if (!view || image.width <= 0 || image.height <= 0) {
      return null;
    }
    const inner = { width: view.width - 2 * PAD, height: view.height - 2 * PAD };
    if (inner.width <= 0 || inner.height <= 0) {
      return null;
    }
    const t = fitContain(image, inner);
    return {
      left: PAD + t.offsetX,
      top: PAD + t.offsetY,
      width: image.width * t.scale,
      height: image.height * t.scale,
    };
  }, [image, view]);

  // Latest values for PanResponder callbacks (created once per handle).
  const latest = useRef({ rect, fitted, min, onChange });
  latest.current = { rect, fitted, min, onChange };

  const responders = useMemo(() => {
    const make = (handle: CropHandle) => {
      let start: Rect = FULL_CROP;
      return PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          start = latest.current.rect;
        },
        onPanResponderMove: (_, g) => {
          const { fitted: f, min: m, onChange: cb } = latest.current;
          if (!f || f.width <= 0 || f.height <= 0) {
            return;
          }
          cb(dragCrop(start, handle, g.dx / f.width, g.dy / f.height, m));
        },
      });
    };
    return Object.fromEntries(
      [...CORNERS, ...EDGES, 'move' as const].map(h => [h, make(h)]),
    ) as Record<CropHandle, ReturnType<typeof PanResponder.create>>;
  }, []);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setView({ width, height });
  };

  const box = fitted
    ? {
        left: fitted.left + rect.x * fitted.width,
        top: fitted.top + rect.y * fitted.height,
        width: rect.width * fitted.width,
        height: rect.height * fitted.height,
      }
    : null;

  const cornerAt = (h: CropHandle) => {
    if (!box) {
      return { left: 0, top: 0 };
    }
    const x = h === 'tl' || h === 'bl' ? box.left : box.left + box.width;
    const y = h === 'tl' || h === 'tr' ? box.top : box.top + box.height;
    return { left: x - CORNER_TOUCH / 2, top: y - CORNER_TOUCH / 2 };
  };

  const edgeAt = (h: CropHandle) => {
    if (!box) {
      return {};
    }
    // Edge strips span the middle of each side, leaving the corners to the corner handles.
    const along = (len: number) => Math.max(0, len - CORNER_TOUCH);
    switch (h) {
      case 'top':
      case 'bottom':
        return {
          left: box.left + CORNER_TOUCH / 2,
          top: (h === 'top' ? box.top : box.top + box.height) - EDGE_TOUCH / 2,
          width: along(box.width),
          height: EDGE_TOUCH,
        };
      default:
        return {
          left: (h === 'left' ? box.left : box.left + box.width) - EDGE_TOUCH / 2,
          top: box.top + CORNER_TOUCH / 2,
          width: EDGE_TOUCH,
          height: along(box.height),
        };
    }
  };

  return (
    <View
      style={styles.cropRoot}
      onLayout={onLayout}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    >
      {fitted && box ? (
        <>
          <View style={[styles.abs, fitted, styles.imageTile]}>
            <Checkerboard />
            <Image
              source={{ uri }}
              resizeMode="stretch"
              style={StyleSheet.absoluteFill}
              accessible={false}
            />
          </View>

          {/* Dimmed area outside the crop box (inside the image). */}
          <View
            pointerEvents="none"
            style={[
              styles.abs,
              styles.dim,
              {
                left: fitted.left,
                top: fitted.top,
                width: fitted.width,
                height: box.top - fitted.top,
              },
            ]}
          />
          <View
            pointerEvents="none"
            style={[
              styles.abs,
              styles.dim,
              {
                left: fitted.left,
                top: box.top + box.height,
                width: fitted.width,
                height: fitted.top + fitted.height - box.top - box.height,
              },
            ]}
          />
          <View
            pointerEvents="none"
            style={[
              styles.abs,
              styles.dim,
              {
                left: fitted.left,
                top: box.top,
                width: box.left - fitted.left,
                height: box.height,
              },
            ]}
          />
          <View
            pointerEvents="none"
            style={[
              styles.abs,
              styles.dim,
              {
                left: box.left + box.width,
                top: box.top,
                width: fitted.left + fitted.width - box.left - box.width,
                height: box.height,
              },
            ]}
          />

          {/* The box itself: drag inside to move it. */}
          <View {...responders.move.panHandlers} style={[styles.abs, styles.box, box]} />

          {EDGES.map(h => (
            <View
              key={h}
              {...responders[h].panHandlers}
              style={[styles.abs, styles.center, edgeAt(h)]}
            >
              <View style={h === 'top' || h === 'bottom' ? styles.edgeBarH : styles.edgeBarV} />
            </View>
          ))}

          {CORNERS.map(h => (
            <View
              key={h}
              {...responders[h].panHandlers}
              style={[styles.abs, styles.cornerTouch, cornerAt(h)]}
            >
              <View style={styles.cornerMark} />
            </View>
          ))}
        </>
      ) : null}
    </View>
  );
}

type SheetProps = {
  visible: boolean;
  /** The image to crop (its full, uncropped extraction) and its pixel size. */
  uri: string | null;
  image: Box | null;
  /** Starting crop in fractions of `image` (FULL_CROP when none). */
  initial: Rect;
  /** May be async (e.g. writes the cropped PNG); the sheet shows progress until it settles. */
  onDone: (crop: Rect) => void | Promise<void>;
  onCancel: () => void;
  title?: string;
};

/**
 * Crop mode for a signature PNG: drag the box (corners, edges, inside), or use the inset steppers
 * (screen-reader friendly). Reset returns to the whole image.
 */
export function SignatureCropSheet({
  visible,
  uri,
  image,
  initial,
  onDone,
  onCancel,
  title = 'Crop signature',
}: SheetProps) {
  const min = useMemo(
    () => (image ? cropMinSize(image.width, image.height) : { width: 1, height: 1 }),
    [image],
  );
  const [rect, setRect] = useState<Rect>(initial);
  const [busy, setBusy] = useState(false);

  // Start from `initial` each time the sheet opens (or the image changes underneath it).
  const initialRef = useRef(initial);
  initialRef.current = initial;
  useEffect(() => {
    if (visible) {
      setRect(clampCrop(initialRef.current, min));
      setBusy(false);
    }
  }, [visible, uri, min]);

  const insets = cropInsets(rect);
  const done = async () => {
    setBusy(true);
    try {
      await onDone(clampCrop(rect, min));
    } finally {
      setBusy(false);
    }
  };

  const stepper = (edge: CropEdge) => {
    const name = EDGE_NAMES[edge];
    const next = (inward: boolean) => stepCropEdge(rect, edge, inward, min);
    const sameAs = (r: Rect) =>
      Math.abs(r.x - rect.x) < 1e-9 &&
      Math.abs(r.y - rect.y) < 1e-9 &&
      Math.abs(r.width - rect.width) < 1e-9 &&
      Math.abs(r.height - rect.height) < 1e-9;
    return (
      <View key={edge} style={styles.stepper}>
        <IconButton
          icon="minus"
          variant="tonal"
          label={`${name} edge out`}
          disabled={busy || sameAs(next(false))}
          onPress={() => setRect(next(false))}
        />
        <Text
          variant="label"
          style={styles.stepLabel}
          accessibilityLabel={`${name} edge inset ${insets[edge]} percent`}
        >
          {`${name} ${insets[edge]}%`}
        </Text>
        <IconButton
          icon="plus"
          variant="tonal"
          label={`${name} edge in`}
          disabled={busy || sameAs(next(true))}
          onPress={() => setRect(next(true))}
        />
      </View>
    );
  };

  return (
    <BottomSheet visible={visible} onClose={busy ? () => {} : onCancel} title={title}>
      <View style={styles.sheet}>
        <View
          style={styles.stage}
          accessible
          accessibilityLabel={`Crop area. Insets: left ${insets.left}, top ${insets.top}, right ${insets.right}, bottom ${insets.bottom} percent. Use the buttons below to adjust.`}
        >
          {uri && image ? (
            <SignatureCropper uri={uri} image={image} rect={rect} min={min} onChange={setRect} />
          ) : null}
        </View>
        <Text variant="caption" color={paper.textSecondary}>
          Drag the corners or edges, or move the box. Transparency is kept.
        </Text>
        <View style={styles.steppers}>
          {(['left', 'right', 'top', 'bottom'] as const).map(stepper)}
        </View>
        <View style={styles.actions}>
          <Button
            label="Reset"
            icon="reset"
            variant="ghost"
            size="md"
            disabled={busy || isFullCrop(rect)}
            onPress={() => setRect(FULL_CROP)}
          />
          <View style={styles.flex} />
          <Button label="Cancel" variant="secondary" size="md" disabled={busy} onPress={onCancel} />
          <Button
            label="Done"
            icon="check"
            size="md"
            loading={busy}
            disabled={!uri || !image}
            onPress={done}
          />
        </View>
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  abs: { position: 'absolute' },
  center: { alignItems: 'center', justifyContent: 'center' },
  sheet: { paddingHorizontal: layout.gutter, gap: space.md, paddingBottom: space.sm },
  stage: {
    height: 260,
    borderRadius: radius.md,
    backgroundColor: paper.surfaceSunken,
    overflow: 'hidden',
  },
  cropRoot: { flex: 1 },
  imageTile: { overflow: 'hidden' },
  dim: { backgroundColor: DIM },
  box: { borderWidth: 2, borderColor: LINE },
  edgeBarH: { width: 28, height: 4, borderRadius: 2, backgroundColor: LINE },
  edgeBarV: { width: 4, height: 28, borderRadius: 2, backgroundColor: LINE },
  cornerTouch: {
    width: CORNER_TOUCH,
    height: CORNER_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cornerMark: {
    width: CORNER_MARK,
    height: CORNER_MARK,
    borderRadius: CORNER_MARK / 2,
    borderWidth: 3,
    borderColor: LINE,
    backgroundColor: paper.surface,
  },
  steppers: { flexDirection: 'row', flexWrap: 'wrap', rowGap: space.sm, columnGap: space.md },
  stepper: {
    flexGrow: 1,
    flexBasis: '45%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  stepLabel: { flex: 1, textAlign: 'center' },
  actions: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
});
