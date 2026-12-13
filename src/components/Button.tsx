import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { immersive, paper, radius, space } from '../theme';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'immersive';
export type ButtonSize = 'lg' | 'md' | 'sm';

type Props = {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  disabled?: boolean;
  loading?: boolean;
  accessibilityHint?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

const HEIGHT: Record<ButtonSize, number> = { lg: 56, md: 48, sm: 40 };

const palette: Record<
  ButtonVariant,
  { bg: string; pressed: string; fg: string; border?: string; ripple: string }
> = {
  primary: {
    bg: paper.accent,
    pressed: paper.accentPressed,
    fg: paper.onAccent,
    ripple: 'rgba(255,255,255,0.16)',
  },
  secondary: {
    bg: paper.surface,
    pressed: paper.surfaceSunken,
    fg: paper.textPrimary,
    border: paper.borderStrong,
    ripple: paper.ripple,
  },
  ghost: {
    bg: 'transparent',
    pressed: paper.surfaceSunken,
    fg: paper.accentText,
    ripple: paper.ripple,
  },
  danger: { bg: paper.danger, pressed: '#912018', fg: '#FFFFFF', ripple: 'rgba(255,255,255,0.16)' },
  immersive: {
    bg: immersive.surfaceRaised,
    pressed: '#1B2D49',
    fg: immersive.text,
    ripple: immersive.ripple,
  },
};

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  icon,
  disabled,
  loading,
  accessibilityHint,
  style,
  testID,
}: Props) {
  const p = palette[variant];
  const inactive = disabled || loading;
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!disabled, busy: !!loading }}
      android_ripple={{ color: p.ripple, borderless: false }}
      style={({ pressed }) => [
        styles.base,
        {
          height: HEIGHT[size],
          backgroundColor: pressed ? p.pressed : p.bg,
          borderColor: p.border ?? 'transparent',
          borderWidth: p.border ? StyleSheet.hairlineWidth * 2 : 0,
          paddingHorizontal: size === 'sm' ? space.md : space.xl,
          opacity: disabled ? 0.4 : 1,
        },
        style,
      ]}
    >
      {/* Label stays mounted while loading so the button never changes width. */}
      <View style={[styles.row, loading && styles.hidden]}>
        {icon ? <Icon name={icon} size={20} color={p.fg} /> : null}
        <Text variant={size === 'sm' ? 'label' : 'bodyStrong'} color={p.fg} numberOfLines={1}>
          {label}
        </Text>
      </View>
      {loading ? <ActivityIndicator style={StyleSheet.absoluteFill} color={p.fg} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  hidden: { opacity: 0 },
});
