import type { TextStyle } from 'react-native';

/**
 * Inter is bundled under android/app/src/main/assets/fonts. On Android each weight is a separate
 * family name (file name without extension); fontWeight must NOT be combined with it, or Android
 * may synthesise a fake bold.
 */
export const fonts = {
  regular: 'Inter-Regular',
  medium: 'Inter-Medium',
  semibold: 'Inter-SemiBold',
  bold: 'Inter-Bold',
} as const;

type TypeStyle = Pick<
  TextStyle,
  'fontFamily' | 'fontSize' | 'lineHeight' | 'letterSpacing' | 'textTransform'
>;

export const type = {
  display: { fontFamily: fonts.semibold, fontSize: 30, lineHeight: 36, letterSpacing: -0.6 },
  title: { fontFamily: fonts.semibold, fontSize: 22, lineHeight: 28, letterSpacing: -0.3 },
  headline: { fontFamily: fonts.semibold, fontSize: 18, lineHeight: 24, letterSpacing: -0.2 },
  body: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 24, letterSpacing: 0 },
  bodyStrong: { fontFamily: fonts.medium, fontSize: 16, lineHeight: 24, letterSpacing: 0 },
  callout: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, letterSpacing: 0 },
  label: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 20, letterSpacing: 0.1 },
  caption: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 16, letterSpacing: 0.2 },
  overline: {
    fontFamily: fonts.semibold,
    fontSize: 11,
    lineHeight: 16,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
} satisfies Record<string, TypeStyle>;

export type TypeVariant = keyof typeof type;

/** Max font scale per variant (DESIGN_SPEC §3). */
export const maxFontScale: Record<TypeVariant, number> = {
  display: 1.3,
  title: 1.3,
  headline: 1.45,
  body: 1.6,
  bodyStrong: 1.6,
  callout: 1.6,
  label: 1.3,
  caption: 1.45,
  overline: 1.3,
};
