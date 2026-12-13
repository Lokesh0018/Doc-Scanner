import React, { useMemo, useRef, useState } from 'react';
import {
  Image,
  PanResponder,
  StyleSheet,
  View,
  type AccessibilityActionEvent,
  type LayoutChangeEvent,
} from 'react-native';
import Svg, { Line, Polygon } from 'react-native-svg';
import {
  clampPoint,
  fitContain,
  quadFromPoints,
  quadPoints,
  toImage,
  toView,
  type Box,
  type Pt,
} from '../domain/geometry';
import type { Quad } from '../domain/types';
import { immersive } from '../theme';

type Props = {
  /** EXIF-corrected preview image and its pixel size; `quad` is in this pixel space. */
  uri: string;
  image: Box;
  quad: Quad;
  invalid: boolean;
  onChange: (q: Quad) => void;
};

const HANDLE_TOUCH = 48;
const HANDLE_RING = 28;
const LOUPE = 120;
const ZOOM = 2.5;
const NAMES = ['Top-left', 'Top-right', 'Bottom-right', 'Bottom-left'];

/**
 * Four-corner crop editor. All geometry flows through one fit transform (domain/geometry) so the
 * drawn outline, the drag input and the stored coordinates can never disagree.
 */
export function CropEditor({ uri, image, quad, invalid, onChange }: Props) {
  const [view, setView] = useState<Box | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const t = useMemo(() => (view ? fitContain(image, view) : null), [image, view]);

  // Latest values for PanResponder callbacks (created once per handle).
  const latest = useRef({ quad, t, onChange, image });
  latest.current = { quad, t, onChange, image };

  const responders = useMemo(
    () =>
      [0, 1, 2, 3].map(i => {
        let start: Pt = { x: 0, y: 0 };
        return PanResponder.create({
          onStartShouldSetPanResponder: () => true,
          onMoveShouldSetPanResponder: () => true,
          onPanResponderTerminationRequest: () => false,
          onPanResponderGrant: () => {
            const { quad: q, t: tr } = latest.current;
            if (tr) {
              start = toView(quadPoints(q)[i], tr);
            }
            setDragging(i);
          },
          onPanResponderMove: (_, g) => {
            const { quad: q, t: tr, onChange: cb, image: img } = latest.current;
            if (!tr) {
              return;
            }
            const p = clampPoint(toImage({ x: start.x + g.dx, y: start.y + g.dy }, tr), img);
            const pts = [...quadPoints(q)];
            pts[i] = p;
            cb(quadFromPoints(pts));
          },
          onPanResponderRelease: () => setDragging(null),
          onPanResponderTerminate: () => setDragging(null),
        });
      }),
    [],
  );

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setView({ width, height });
  };

  const moveBy = (i: number, dx: number, dy: number) => {
    const pts = [...quadPoints(quad)];
    pts[i] = clampPoint({ x: pts[i].x + dx, y: pts[i].y + dy }, image);
    onChange(quadFromPoints(pts));
  };

  const onA11yAction = (i: number) => (e: AccessibilityActionEvent) => {
    const step = { x: image.width * 0.01, y: image.height * 0.01 };
    switch (e.nativeEvent.actionName) {
      case 'moveLeft':
        return moveBy(i, -step.x, 0);
      case 'moveRight':
        return moveBy(i, step.x, 0);
      case 'moveUp':
        return moveBy(i, 0, -step.y);
      case 'moveDown':
        return moveBy(i, 0, step.y);
    }
  };

  const color = invalid ? immersive.detectWarn : immersive.detect;
  const viewPts = t ? quadPoints(quad).map(p => toView(p, t)) : [];
  const fitted = t
    ? {
        left: t.offsetX,
        top: t.offsetY,
        width: image.width * t.scale,
        height: image.height * t.scale,
      }
    : null;

  return (
    <View style={styles.root} onLayout={onLayout}>
      {fitted ? (
        <Image
          source={{ uri }}
          style={[styles.image, fitted]}
          resizeMode="stretch"
          accessible={false}
        />
      ) : null}

      {t ? (
        <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
          <Polygon
            points={viewPts.map(p => `${p.x},${p.y}`).join(' ')}
            fill={invalid ? 'rgba(245,181,68,0.14)' : immersive.detectFill}
            stroke={color}
            strokeWidth={2.5}
            strokeLinejoin="round"
          />
          {/* Edge midpoint ticks help judge straightness. */}
          {viewPts.map((p, i) => {
            const q = viewPts[(i + 1) % 4];
            const mx = (p.x + q.x) / 2;
            const my = (p.y + q.y) / 2;
            return (
              <Line
                key={i}
                x1={mx - 1}
                y1={my - 1}
                x2={mx + 1}
                y2={my + 1}
                stroke={color}
                strokeWidth={6}
                strokeLinecap="round"
              />
            );
          })}
        </Svg>
      ) : null}

      {t
        ? viewPts.map((p, i) => (
            <View
              key={i}
              {...responders[i].panHandlers}
              accessible
              accessibilityRole="adjustable"
              accessibilityLabel={`${NAMES[i]} corner`}
              accessibilityHint="Drag to adjust. Use actions to move it in small steps."
              accessibilityActions={[
                { name: 'moveUp', label: 'Move up' },
                { name: 'moveDown', label: 'Move down' },
                { name: 'moveLeft', label: 'Move left' },
                { name: 'moveRight', label: 'Move right' },
              ]}
              onAccessibilityAction={onA11yAction(i)}
              hitSlop={8}
              style={[
                styles.handleTouch,
                { left: p.x - HANDLE_TOUCH / 2, top: p.y - HANDLE_TOUCH / 2 },
              ]}
            >
              <View
                style={[
                  styles.handleRing,
                  { borderColor: color },
                  dragging === i && styles.handleActive,
                ]}
              />
            </View>
          ))
        : null}

      {t && fitted && dragging != null ? (
        <Loupe
          uri={uri}
          fitted={fitted}
          at={viewPts[dragging]}
          color={color}
          // Keep the loupe away from the finger: opposite side of the screen.
          side={viewPts[dragging].x < (view?.width ?? 0) / 2 ? 'right' : 'left'}
        />
      ) : null}
    </View>
  );
}

function Loupe({
  uri,
  fitted,
  at,
  color,
  side,
}: {
  uri: string;
  fitted: { left: number; top: number; width: number; height: number };
  at: Pt;
  color: string;
  side: 'left' | 'right';
}) {
  // Image scaled by ZOOM, positioned so `at` sits at the loupe centre.
  const left = LOUPE / 2 - (at.x - fitted.left) * ZOOM;
  const top = LOUPE / 2 - (at.y - fitted.top) * ZOOM;
  return (
    <View
      style={[styles.loupe, side === 'left' ? styles.loupeLeft : styles.loupeRight]}
      pointerEvents="none"
    >
      <Image
        source={{ uri }}
        resizeMode="stretch"
        style={[
          styles.image,
          { left, top, width: fitted.width * ZOOM, height: fitted.height * ZOOM },
        ]}
      />
      <View style={[styles.crossH, { backgroundColor: color }]} />
      <View style={[styles.crossV, { backgroundColor: color }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  image: { position: 'absolute' },
  handleTouch: {
    position: 'absolute',
    width: HANDLE_TOUCH,
    height: HANDLE_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  handleRing: {
    width: HANDLE_RING,
    height: HANDLE_RING,
    borderRadius: HANDLE_RING / 2,
    borderWidth: 3,
    backgroundColor: 'rgba(5,14,28,0.35)',
  },
  handleActive: { transform: [{ scale: 1.25 }], backgroundColor: 'rgba(63,178,234,0.25)' },
  loupe: {
    position: 'absolute',
    top: 12,
    width: LOUPE,
    height: LOUPE,
    borderRadius: LOUPE / 2,
    overflow: 'hidden',
    borderWidth: 3,
    borderColor: immersive.text,
    backgroundColor: immersive.bg,
  },
  loupeLeft: { left: 12 },
  loupeRight: { right: 12 },
  crossH: { position: 'absolute', left: LOUPE / 2 - 10, top: LOUPE / 2 - 1, width: 20, height: 2 },
  crossV: { position: 'absolute', left: LOUPE / 2 - 1, top: LOUPE / 2 - 10, width: 2, height: 20 },
});
