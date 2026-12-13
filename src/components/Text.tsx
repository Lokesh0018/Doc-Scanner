import React from 'react';
import { Text as RNText, type TextProps, type TextStyle, StyleSheet } from 'react-native';
import { maxFontScale, paper, type, type TypeVariant } from '../theme';

type Props = TextProps & {
  variant?: TypeVariant;
  color?: string;
  align?: TextStyle['textAlign'];
  tabular?: boolean;
};

/** The only text primitive used in the app: enforces the type scale and font-scaling caps. */
export function Text({
  variant = 'body',
  color = paper.textPrimary,
  align,
  tabular,
  style,
  ...rest
}: Props) {
  return (
    <RNText
      maxFontSizeMultiplier={maxFontScale[variant]}
      {...rest}
      style={[
        type[variant],
        { color },
        align ? { textAlign: align } : null,
        tabular ? styles.tabular : null,
        style,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  tabular: { fontVariant: ['tabular-nums'] },
});
