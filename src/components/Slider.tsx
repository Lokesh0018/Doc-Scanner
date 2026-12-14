import React, { useMemo, useRef, useState } from 'react';
import { PanResponder, StyleSheet, View } from 'react-native';
import { paper, space } from '../theme';
import { Text } from './Text';

type Props = {
  label: string;
  /** 0–1. */
  value: number;
  /** Called once the thumb is released (or on an accessibility step), not on every move. */
  onCommit: (v: number) => void;
  step?: number;
  /** Text under the ends of the track, e.g. ['Less', 'More']. */
  ends?: [string, string];
  disabled?: boolean;
};

const THUMB = 28;

/** Minimal 0–1 slider (PanResponder; no extra dependency). Adjustable for screen readers. */
export function Slider({ label, value, onCommit, step = 0.1, ends, disabled }: Props) {
  const [width, setWidth] = useState(0);
  const [drag, setDrag] = useState<number | null>(null);
  const live = useRef({ width, value, onCommit, disabled, start: 0, current: value });
  live.current.width = width;
  live.current.value = value;
  live.current.onCommit = onCommit;
  live.current.disabled = disabled;
  const shown = drag ?? value;

  const responder = useMemo(() => {
    const at = (x: number) => {
      const w = live.current.width - THUMB;
      return w > 0 ? Math.min(1, Math.max(0, (x - THUMB / 2) / w)) : live.current.value;
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => !live.current.disabled,
      onMoveShouldSetPanResponder: () => !live.current.disabled,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: e => {
        const v = at(e.nativeEvent.locationX);
        live.current.start = e.nativeEvent.locationX;
        live.current.current = v;
        setDrag(v);
      },
      onPanResponderMove: (_, g) => {
        const v = at(live.current.start + g.dx);
        live.current.current = v;
        setDrag(v);
      },
      onPanResponderRelease: () => {
        setDrag(null);
        live.current.onCommit(live.current.current);
      },
      onPanResponderTerminate: () => setDrag(null),
    });
  }, []);

  const pct = Math.round(shown * 100);
  const thumbLeft = Math.max(0, (width - THUMB) * shown);
  return (
    <View style={[styles.root, disabled && styles.disabled]}>
      <View style={styles.labelRow}>
        <Text variant="label">{label}</Text>
        <Text variant="callout" color={paper.textSecondary} tabular>
          {pct}%
        </Text>
      </View>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ min: 0, max: 100, now: pct, text: `${pct}%` }}
        accessibilityState={{ disabled: !!disabled }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={e => {
          if (disabled) {
            return;
          }
          const d = e.nativeEvent.actionName === 'increment' ? step : -step;
          onCommit(Math.min(1, Math.max(0, value + d)));
        }}
        onLayout={e => setWidth(e.nativeEvent.layout.width)}
        style={styles.hit}
        {...responder.panHandlers}
      >
        <View style={styles.track} pointerEvents="none">
          <View style={[styles.fill, { width: thumbLeft + THUMB / 2 }]} />
        </View>
        <View style={[styles.thumb, { left: thumbLeft }]} pointerEvents="none" />
      </View>
      {ends ? (
        <View style={styles.labelRow}>
          <Text variant="caption" color={paper.textSecondary}>
            {ends[0]}
          </Text>
          <Text variant="caption" color={paper.textSecondary}>
            {ends[1]}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: space.xs },
  disabled: { opacity: 0.5 },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  hit: { height: 48, justifyContent: 'center' },
  track: {
    height: 4,
    marginHorizontal: THUMB / 2,
    borderRadius: 2,
    backgroundColor: paper.borderStrong,
    overflow: 'hidden',
  },
  fill: { height: 4, backgroundColor: paper.accent, marginLeft: -THUMB / 2 },
  thumb: {
    position: 'absolute',
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    backgroundColor: paper.surface,
    borderWidth: 2,
    borderColor: paper.accent,
  },
});
