import type { ViewStyle } from 'react-native';

export const space = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
  huge: 40,
  giant: 56,
} as const;

export const radius = {
  sm: 6,
  md: 8,
  lg: 12,
  xl: 16,
  full: 999,
} as const;

/** Screen horizontal gutter and max content width for large screens (DESIGN_SPEC §4). */
export const layout = {
  gutter: space.xl,
  maxContentWidth: 560,
  headerHeight: 56,
  minTouch: 48,
} as const;

const shadow = (elevation: number, opacity: number, blur: number, y: number): ViewStyle => ({
  elevation,
  shadowColor: '#101828',
  shadowOpacity: opacity,
  shadowRadius: blur,
  shadowOffset: { width: 0, height: y },
});

export const elevation = {
  e0: {} as ViewStyle,
  e1: shadow(2, 0.06, 4, 1),
  e2: shadow(8, 0.1, 16, 4),
  e3: shadow(16, 0.16, 28, 10),
} as const;

export const motion = {
  fast: 120,
  base: 200,
  slow: 280,
} as const;
