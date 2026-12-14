import React from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { elevation, paper, radius, space } from '../theme';
import { Text } from './Text';

type Option<T extends string> = { value: T; label: string };

type Props<T extends string> = {
  label: string;
  options: Option<T>[];
  value: T;
  onChange: (v: T) => void;
  /**
   * Segments size to their labels and fill the width when they fit, scrolling sideways when they
   * don't (narrow phones, large font scale) — instead of truncating labels.
   */
  scrollable?: boolean;
};

export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  scrollable,
}: Props<T>) {
  const segments = options.map(o => {
    const selected = o.value === value;
    return (
      <Pressable
        key={o.value}
        onPress={() => onChange(o.value)}
        accessibilityRole="radio"
        accessibilityLabel={o.label}
        accessibilityState={{ selected, checked: selected }}
        style={[styles.segment, scrollable && styles.segmentFit, selected && styles.selected]}
      >
        <Text
          variant="label"
          color={selected ? paper.textPrimary : paper.textSecondary}
          numberOfLines={1}
        >
          {o.label}
        </Text>
      </Pressable>
    );
  });
  if (scrollable) {
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        accessibilityRole="radiogroup"
        accessibilityLabel={label}
        style={styles.scroll}
        contentContainerStyle={[styles.track, styles.trackFit]}
      >
        {segments}
      </ScrollView>
    );
  }
  return (
    <View style={styles.track} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {segments}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    backgroundColor: paper.surfaceSunken,
    borderRadius: radius.md,
    padding: 3,
    gap: 3,
  },
  segment: {
    flex: 1,
    minHeight: 40,
    borderRadius: radius.md - 3,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.sm,
  },
  scroll: { flexGrow: 0, borderRadius: radius.md },
  trackFit: { flexGrow: 1 },
  segmentFit: { flex: 0, flexGrow: 1, paddingHorizontal: space.md },
  selected: { backgroundColor: paper.surface, ...elevation.e1 },
});
