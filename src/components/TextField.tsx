import React, { useState } from 'react';
import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';
import { fonts, paper, radius, space } from '../theme';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

type Props = Omit<TextInputProps, 'style'> & {
  label: string;
  error?: string;
  suffix?: string;
  /** Trailing control inside the field, e.g. a show/hide password toggle. */
  accessory?: React.ReactNode;
  /** Decorative leading icon. */
  icon?: IconName;
  /** Extra content under the field (e.g. a password checklist). */
  below?: React.ReactNode;
};

export function TextField({ label, error, suffix, accessory, icon, below, ...input }: Props) {
  const [focused, setFocused] = useState(false);
  const borderColor = error ? paper.danger : focused ? paper.accent : paper.borderStrong;
  return (
    <View style={styles.root}>
      <Text variant="label" color={paper.textPrimary}>
        {label}
      </Text>
      <View style={[styles.box, { borderColor }, focused || error ? styles.boxActive : null]}>
        {icon ? (
          <View style={styles.lead} importantForAccessibility="no">
            <Icon name={icon} size={20} color={focused ? paper.accentText : paper.textTertiary} />
          </View>
        ) : null}
        <TextInput
          {...input}
          accessibilityLabel={label}
          accessibilityHint={error}
          onFocus={e => {
            setFocused(true);
            input.onFocus?.(e);
          }}
          onBlur={e => {
            setFocused(false);
            input.onBlur?.(e);
          }}
          placeholderTextColor={paper.textTertiary}
          selectionColor={paper.accent}
          cursorColor={paper.accent}
          maxFontSizeMultiplier={1.4}
          style={styles.input}
        />
        {suffix ? (
          <Text variant="body" color={paper.textTertiary}>
            {suffix}
          </Text>
        ) : null}
        {accessory}
      </View>
      {error ? (
        <Text variant="caption" color={paper.danger} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
      {below}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: space.xs },
  box: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: paper.surface,
    borderRadius: radius.lg,
    paddingHorizontal: space.md,
    borderWidth: 1,
  },
  boxActive: { borderWidth: 2, paddingHorizontal: space.md - 1 },
  lead: { marginRight: space.sm },
  input: {
    flex: 1,
    fontFamily: fonts.regular,
    fontSize: 16,
    color: paper.textPrimary,
    paddingVertical: space.md,
  },
});
