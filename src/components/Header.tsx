import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { immersive, layout, paper, space } from '../theme';
import { IconButton } from './IconButton';
import { Text } from './Text';

type Props = {
  title?: string;
  subtitle?: string;
  onBack?: () => void;
  backIcon?: 'back' | 'close';
  backLabel?: string;
  actions?: React.ReactNode;
  tone?: 'paper' | 'immersive';
  /** Large title rendered under the bar (Home, Settings). */
  large?: boolean;
  /** Hairline under the bar — set when content scrolls beneath it. */
  divider?: boolean;
};

export function Header({
  title,
  subtitle,
  onBack,
  backIcon = 'back',
  backLabel = 'Back',
  actions,
  tone = 'paper',
  large,
  divider,
}: Props) {
  const insets = useSafeAreaInsets();
  const dark = tone === 'immersive';
  const fg = dark ? immersive.text : paper.textPrimary;
  const fg2 = dark ? immersive.textSecondary : paper.textSecondary;
  return (
    <View
      style={[
        { paddingTop: insets.top },
        divider && {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: dark ? immersive.border : paper.border,
        },
      ]}
    >
      <View style={styles.bar}>
        {onBack ? (
          <IconButton
            icon={backIcon}
            label={backLabel}
            onPress={onBack}
            variant={dark ? 'immersive' : 'plain'}
          />
        ) : (
          <View style={styles.spacer} />
        )}
        <View style={styles.titleBox} accessibilityRole="header">
          {!large && title ? (
            <Text variant="headline" color={fg} numberOfLines={1}>
              {title}
            </Text>
          ) : null}
          {!large && subtitle ? (
            <Text variant="caption" color={fg2} numberOfLines={1} tabular>
              {subtitle}
            </Text>
          ) : null}
        </View>
        <View style={styles.actions}>{actions}</View>
      </View>
      {large && title ? (
        <View style={styles.large}>
          <Text variant="title" color={fg} accessibilityRole="header">
            {title}
          </Text>
          {subtitle ? (
            <Text variant="callout" color={fg2}>
              {subtitle}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    height: layout.headerHeight,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.xs,
  },
  spacer: { width: space.lg },
  titleBox: { flex: 1, paddingHorizontal: space.xs },
  actions: { flexDirection: 'row', alignItems: 'center' },
  large: { paddingHorizontal: layout.gutter, paddingBottom: space.md, gap: space.xs },
});
