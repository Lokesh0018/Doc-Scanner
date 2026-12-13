import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { immersive, paper, radius, space } from '../theme';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

type Tone = 'info' | 'warning' | 'danger' | 'success' | 'immersive';

const tones: Record<Tone, { bg: string; fg: string; border: string; icon: IconName }> = {
  info: {
    bg: paper.accentSoft,
    fg: paper.accentText,
    border: 'rgba(8,125,187,0.25)',
    icon: 'info',
  },
  warning: {
    bg: paper.warningSoft,
    fg: paper.warning,
    border: 'rgba(154,91,0,0.25)',
    icon: 'alert',
  },
  danger: { bg: paper.dangerSoft, fg: paper.danger, border: 'rgba(180,35,24,0.25)', icon: 'alert' },
  success: {
    bg: paper.successSoft,
    fg: paper.success,
    border: 'rgba(21,115,71,0.25)',
    icon: 'check',
  },
  immersive: {
    bg: immersive.surfaceRaised,
    fg: immersive.text,
    border: immersive.border,
    icon: 'info',
  },
};

type Props = {
  tone?: Tone;
  title?: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
};

export function Banner({ tone = 'info', title, message, actionLabel, onAction }: Props) {
  const t = tones[tone];
  const body = tone === 'immersive' ? immersive.textSecondary : paper.textPrimary;
  return (
    <View
      style={[styles.box, { backgroundColor: t.bg, borderColor: t.border }]}
      accessibilityRole={tone === 'danger' || tone === 'warning' ? 'alert' : undefined}
    >
      <Icon name={t.icon} size={20} color={t.fg} />
      <View style={styles.text}>
        {title ? (
          <Text variant="label" color={tone === 'immersive' ? immersive.text : paper.textPrimary}>
            {title}
          </Text>
        ) : null}
        <Text variant="callout" color={body}>
          {message}
        </Text>
        {actionLabel && onAction ? (
          <Pressable
            onPress={onAction}
            accessibilityRole="button"
            accessibilityLabel={actionLabel}
            hitSlop={12}
            style={styles.action}
          >
            <Text variant="label" color={t.fg}>
              {actionLabel}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: 'flex-start',
  },
  text: { flex: 1, gap: 2 },
  action: { alignSelf: 'flex-start', marginTop: space.xs, paddingVertical: space.xs },
});
