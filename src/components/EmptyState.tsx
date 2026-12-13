import React from 'react';
import { StyleSheet, View } from 'react-native';
import { immersive, paper, space } from '../theme';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

type Props = {
  icon: IconName;
  title: string;
  message: string;
  children?: React.ReactNode;
  tone?: 'paper' | 'immersive';
};

export function EmptyState({ icon, title, message, children, tone = 'paper' }: Props) {
  const dark = tone === 'immersive';
  return (
    <View style={styles.root}>
      <View
        style={[
          styles.badge,
          { backgroundColor: dark ? immersive.surfaceRaised : paper.surfaceSunken },
        ]}
      >
        <Icon name={icon} size={32} color={dark ? immersive.textSecondary : paper.textSecondary} />
      </View>
      <Text variant="headline" align="center" color={dark ? immersive.text : paper.textPrimary}>
        {title}
      </Text>
      <Text
        variant="callout"
        align="center"
        color={dark ? immersive.textSecondary : paper.textSecondary}
        style={styles.message}
      >
        {message}
      </Text>
      {children ? <View style={styles.actions}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.xxl,
    paddingHorizontal: space.lg,
  },
  badge: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.sm,
  },
  message: { maxWidth: 300 },
  actions: { marginTop: space.md, gap: space.sm, alignSelf: 'stretch', alignItems: 'center' },
});
