import React from 'react';
import { Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { immersive, paper, radius } from '../theme';
import { Icon, type IconName } from './Icon';

type Variant = 'plain' | 'tonal' | 'immersive';

type Props = {
  icon: IconName;
  /** Required: icon-only controls must be labelled for screen readers. */
  label: string;
  onPress: () => void;
  variant?: Variant;
  color?: string;
  /** Fills closed glyphs, e.g. a filled star for an active favourite. */
  iconFill?: string;
  disabled?: boolean;
  selected?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

export function IconButton({
  icon,
  label,
  onPress,
  variant = 'plain',
  color,
  iconFill,
  disabled,
  selected,
  style,
  testID,
}: Props) {
  const isDark = variant === 'immersive';
  const fg = color ?? (isDark ? immersive.text : paper.textPrimary);
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, selected: selected }}
      hitSlop={4}
      android_ripple={{
        color: isDark ? immersive.ripple : paper.ripple,
        borderless: true,
        radius: 22,
      }}
      style={({ pressed }) => [
        styles.base,
        variant === 'tonal' && { backgroundColor: paper.surfaceSunken },
        pressed && variant !== 'plain' && { opacity: 0.85 },
        disabled && styles.disabled,
        style,
      ]}
    >
      <Icon name={icon} color={fg} fill={iconFill} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    width: 48,
    height: 48,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: { opacity: 0.4 },
});
