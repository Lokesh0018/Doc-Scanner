import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Image,
  PanResponder,
  PixelRatio,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type NativeTouchEvent,
} from 'react-native';
import { clampOffset, clampZoom, DOUBLE_TAP_ZOOM, zoomAround } from '../domain/pdfTools';
import { immersive, motion } from '../theme';
import { usePdfPageImage } from './PdfPageThumb';
import { Text } from './Text';

type Props = {
  uri: string;
  count: number;
  /** Current page (0-based), controlled by the parent. */
  index: number;
  onIndexChange: (index: number) => void;
  /** Single tap (after the double-tap window): toggles the viewer chrome. */
  onTap: () => void;
  width: number;
  height: number;
};

const A4 = 210 / 297;
const TAP_SLOP = 10;
const DOUBLE_TAP_MS = 280;
const SWIPE_FRACTION = 0.18;
const SWIPE_VELOCITY = 0.45;

const contain = (aspect: number, w: number, h: number) => {
  const cw = Math.min(w, h * aspect);
  return { cw, ch: cw / aspect };
};

/**
 * Horizontal page pager with pinch-to-zoom, pan and double-tap zoom, built on one JS responder
 * (no native scroll view), so swipes, pinches and pans never fight each other. Only the current
 * page and its neighbours are mounted; renders come from the shared page cache.
 */
export function PdfPager({ uri, count, index, onIndexChange, onTap, width, height }: Props) {
  const pagerX = useRef(new Animated.Value(-index * width)).current;
  const scale = useRef(new Animated.Value(1)).current;
  const tx = useRef(new Animated.Value(0)).current;
  const ty = useRef(new Animated.Value(0)).current;
  const [zoomed, setZoomed] = useState(false);
  const aspects = useRef(new Map<number, number>());
  const hostRef = useRef<React.ComponentRef<typeof View>>(null);

  // Live values for the responder (created once).
  const z = useRef({ s: 1, x: 0, y: 0 });
  const live = useRef({ index, count, width, height, onIndexChange, onTap, offX: 0, offY: 0 });
  live.current = { ...live.current, index, count, width, height, onIndexChange, onTap };

  const g = useRef({
    mode: 'none' as 'none' | 'swipe' | 'pan' | 'pinch' | 'idle',
    x0: 0,
    y0: 0,
    t0: 0,
    lastX: null as number | null,
    lastY: null as number | null,
    drag: 0,
    moved: false,
    multi: false,
    d0: 1,
    s0: 1,
    tx0: 0,
    ty0: 0,
    mx0: 0,
    my0: 0,
  });
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null);
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const content = () => {
    const l = live.current;
    return contain(aspects.current.get(l.index) ?? A4, l.width, l.height);
  };

  const setZoom = (s: number, x: number, y: number, animate: boolean) => {
    z.current = { s, x, y };
    if (animate) {
      Animated.parallel(
        [
          Animated.timing(scale, { toValue: s, duration: motion.base, useNativeDriver: true }),
          Animated.timing(tx, { toValue: x, duration: motion.base, useNativeDriver: true }),
          Animated.timing(ty, { toValue: y, duration: motion.base, useNativeDriver: true }),
        ],
        { stopTogether: false },
      ).start();
    } else {
      scale.setValue(s);
      tx.setValue(x);
      ty.setValue(y);
    }
    setZoomed(s > 1.3);
  };

  const resetZoom = (animate: boolean) => setZoom(1, 0, 0, animate);

  // Parent-driven page changes (swipe release, jump, prev/next) and rotation/resizes.
  useEffect(() => {
    Animated.timing(pagerX, {
      toValue: -index * width,
      duration: motion.slow,
      easing: Easing.bezier(0.2, 0, 0, 1),
      useNativeDriver: true,
    }).start();
    resetZoom(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, width, height]);

  useEffect(
    () => () => {
      if (tapTimer.current) {
        clearTimeout(tapTimer.current);
      }
    },
    [],
  );

  const responder = useMemo(() => {
    const dist = (t: readonly NativeTouchEvent[]) =>
      Math.max(1, Math.hypot(t[0]!.pageX - t[1]!.pageX, t[0]!.pageY - t[1]!.pageY));
    const mid = (t: readonly NativeTouchEvent[]) => ({
      x: (t[0]!.pageX + t[1]!.pageX) / 2,
      y: (t[0]!.pageY + t[1]!.pageY) / 2,
    });

    const snapPager = () => {
      const l = live.current;
      g.current.drag = 0;
      Animated.timing(pagerX, {
        toValue: -l.index * l.width,
        duration: motion.base,
        useNativeDriver: true,
      }).start();
    };

    const beginPinch = (t: readonly NativeTouchEvent[]) => {
      const s = g.current;
      if (s.mode === 'swipe') {
        snapPager();
      }
      const m = mid(t);
      Object.assign(s, {
        mode: 'pinch',
        moved: true,
        multi: true,
        d0: dist(t),
        s0: z.current.s,
        tx0: z.current.x,
        ty0: z.current.y,
        mx0: m.x,
        my0: m.y,
        lastX: null,
        lastY: null,
      });
    };

    const updatePinch = (t: readonly NativeTouchEvent[]) => {
      const s = g.current;
      const l = live.current;
      const s1 = clampZoom((s.s0 * dist(t)) / s.d0);
      const m = mid(t);
      const { cw, ch } = content();
      const fx = s.mx0 - l.offX - l.width / 2;
      const fy = s.my0 - l.offY - l.height / 2;
      const x = clampOffset(zoomAround(fx, s.tx0, s.s0, s1) + (m.x - s.mx0), cw, l.width, s1);
      const y = clampOffset(zoomAround(fy, s.ty0, s.s0, s1) + (m.y - s.my0), ch, l.height, s1);
      z.current = { s: s1, x, y };
      scale.setValue(s1);
      tx.setValue(x);
      ty.setValue(y);
    };

    const handleTap = (x: number, y: number) => {
      const now = Date.now();
      const prev = lastTap.current;
      if (prev && now - prev.t < DOUBLE_TAP_MS && Math.hypot(x - prev.x, y - prev.y) < 48) {
        if (tapTimer.current) {
          clearTimeout(tapTimer.current);
          tapTimer.current = null;
        }
        lastTap.current = null;
        if (z.current.s > 1.01) {
          resetZoom(true);
        } else {
          const l = live.current;
          const { cw, ch } = content();
          const s1 = DOUBLE_TAP_ZOOM;
          const nx = clampOffset(zoomAround(x - l.offX - l.width / 2, 0, 1, s1), cw, l.width, s1);
          const ny = clampOffset(zoomAround(y - l.offY - l.height / 2, 0, 1, s1), ch, l.height, s1);
          setZoom(s1, nx, ny, true);
        }
        return;
      }
      lastTap.current = { t: now, x, y };
      tapTimer.current = setTimeout(() => {
        tapTimer.current = null;
        lastTap.current = null;
        live.current.onTap();
      }, DOUBLE_TAP_MS);
    };

    const finish = (vx: number, allowTap: boolean, e?: GestureResponderEvent) => {
      const s = g.current;
      const l = live.current;
      if (s.mode === 'swipe') {
        let target = l.index;
        if ((s.drag < -l.width * SWIPE_FRACTION || vx < -SWIPE_VELOCITY) && l.index < l.count - 1) {
          target = l.index + 1;
        } else if ((s.drag > l.width * SWIPE_FRACTION || vx > SWIPE_VELOCITY) && l.index > 0) {
          target = l.index - 1;
        }
        s.drag = 0;
        if (target !== l.index) {
          l.onIndexChange(target); // the parent's index effect animates to the new page
        } else {
          snapPager();
        }
      } else if (s.mode === 'pinch' || s.mode === 'pan') {
        if (z.current.s < 1.02) {
          resetZoom(true);
        } else {
          setZoomed(z.current.s > 1.3);
        }
      } else if (allowTap && e && !s.moved && !s.multi && Date.now() - s.t0 < 350) {
        handleTap(e.nativeEvent.pageX, e.nativeEvent.pageY);
      }
      s.mode = 'none';
      s.lastX = null;
      s.lastY = null;
    };

    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onShouldBlockNativeResponder: () => true,
      onPanResponderGrant: e => {
        const s = g.current;
        Object.assign(s, {
          mode: 'none',
          x0: e.nativeEvent.pageX,
          y0: e.nativeEvent.pageY,
          t0: Date.now(),
          lastX: e.nativeEvent.pageX,
          lastY: e.nativeEvent.pageY,
          drag: 0,
          moved: false,
          multi: false,
        });
        const t = e.nativeEvent.touches;
        if (t.length >= 2) {
          beginPinch(t);
        }
      },
      onPanResponderMove: e => {
        const s = g.current;
        const t = e.nativeEvent.touches;
        if (t.length >= 2) {
          if (s.mode !== 'pinch') {
            beginPinch(t);
          }
          updatePinch(t);
          return;
        }
        const p = t[0] ?? e.nativeEvent;
        if (s.mode === 'pinch') {
          // One finger lifted: keep panning from here.
          s.mode = z.current.s > 1.01 ? 'pan' : 'idle';
          s.lastX = p.pageX;
          s.lastY = p.pageY;
          return;
        }
        if (s.lastX == null || s.lastY == null) {
          s.lastX = p.pageX;
          s.lastY = p.pageY;
          return;
        }
        const dx = p.pageX - s.lastX;
        const dy = p.pageY - s.lastY;
        s.lastX = p.pageX;
        s.lastY = p.pageY;
        const totalX = p.pageX - s.x0;
        const totalY = p.pageY - s.y0;
        if (!s.moved && Math.hypot(totalX, totalY) > TAP_SLOP) {
          s.moved = true;
          if (s.mode === 'none') {
            s.mode =
              z.current.s > 1.01 ? 'pan' : Math.abs(totalX) > Math.abs(totalY) ? 'swipe' : 'idle';
          }
          if (s.mode === 'swipe') {
            s.drag = totalX;
          }
        } else if (s.mode === 'swipe') {
          s.drag += dx;
        }
        const l = live.current;
        if (s.mode === 'swipe') {
          const atEdge = (s.drag > 0 && l.index === 0) || (s.drag < 0 && l.index === l.count - 1);
          pagerX.setValue(-l.index * l.width + (atEdge ? s.drag / 3 : s.drag));
        } else if (s.mode === 'pan') {
          const { cw, ch } = content();
          const x = clampOffset(z.current.x + dx, cw, l.width, z.current.s);
          const y = clampOffset(z.current.y + dy, ch, l.height, z.current.s);
          z.current = { ...z.current, x, y };
          tx.setValue(x);
          ty.setValue(y);
        }
      },
      onPanResponderRelease: (e, gs) => finish(gs.vx, true, e),
      onPanResponderTerminate: (_e, gs) => finish(gs.vx, false),
    });
    // Created once; everything it reads lives in refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onAspect = useCallback((i: number, a: number) => {
    aspects.current.set(i, a);
  }, []);

  const shown = [index - 1, index, index + 1].filter(i => i >= 0 && i < count);

  return (
    <View
      ref={hostRef}
      style={styles.host}
      collapsable={false}
      onLayout={() =>
        hostRef.current?.measureInWindow((x, y) => {
          live.current.offX = x;
          live.current.offY = y;
        })
      }
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={`Page ${index + 1} of ${count}`}
      accessibilityHint="Swipe up or down to change page"
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }, { name: 'activate' }]}
      onAccessibilityAction={ev => {
        if (ev.nativeEvent.actionName === 'increment' && index < count - 1) {
          onIndexChange(index + 1);
        } else if (ev.nativeEvent.actionName === 'decrement' && index > 0) {
          onIndexChange(index - 1);
        } else if (ev.nativeEvent.actionName === 'activate') {
          onTap();
        }
      }}
      {...responder.panHandlers}
    >
      <Animated.View
        style={[styles.strip, { height, transform: [{ translateX: pagerX }] }]}
        pointerEvents="none"
      >
        {shown.map(i => (
          <View key={i} style={[styles.slot, { left: i * width, width, height }]}>
            <Animated.View
              style={
                i === index
                  ? { transform: [{ translateX: tx }, { translateY: ty }, { scale }] }
                  : undefined
              }
            >
              <PageView
                uri={uri}
                index={i}
                width={width}
                height={height}
                hiRes={i === index && zoomed}
                onAspect={onAspect}
              />
            </Animated.View>
          </View>
        ))}
      </Animated.View>
    </View>
  );
}

function PageView({
  uri,
  index,
  width,
  height,
  hiRes,
  onAspect,
}: {
  uri: string;
  index: number;
  width: number;
  height: number;
  hiRes: boolean;
  onAspect: (i: number, a: number) => void;
}) {
  const basePx = PixelRatio.getPixelSizeForLayoutSize(width);
  const base = usePdfPageImage(uri, index, basePx);
  // Sharper render of the current page while zoomed in (capped natively at 2400 px).
  const hi = usePdfPageImage(hiRes ? uri : undefined, index, basePx * 2.5);
  const img = (hiRes ? hi.image : null) ?? base.image;
  const aspect = img ? img.width / img.height : A4;
  useEffect(() => {
    if (img) {
      onAspect(index, aspect);
    }
  }, [img, aspect, index, onAspect]);
  const { cw, ch } = contain(aspect, width, height);
  return (
    <View style={[styles.page, { width: cw, height: ch }]}>
      {img ? (
        <Image
          source={{ uri: img.uri }}
          style={StyleSheet.absoluteFill}
          resizeMode="contain"
          fadeDuration={0}
        />
      ) : base.failed ? (
        <Text variant="callout" color={immersive.textSecondary} align="center">
          Page {index + 1} couldn’t be displayed
        </Text>
      ) : (
        <ActivityIndicator color={immersive.textSecondary} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  host: { flex: 1, overflow: 'hidden', backgroundColor: immersive.bg },
  strip: { position: 'absolute', left: 0, top: 0, right: 0 },
  slot: { position: 'absolute', top: 0, alignItems: 'center', justifyContent: 'center' },
  page: { backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
});
