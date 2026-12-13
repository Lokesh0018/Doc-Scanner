import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { paper, radius, space } from '../theme';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

export function ListGroup({ title, children }: { title?: string; children: React.ReactNode }) {
  const items = React.Children.toArray(children).filter(Boolean);
  return (
    <View style={styles.section}>
      {title ? (
        <Text variant="overline" color={paper.textTertiary} style={styles.groupTitle}>
          {title}
        </Text>
      ) : null}
      <View style={styles.group}>
        {items.map((child, i) => (
          <React.Fragment key={i}>
            {i > 0 ? <View style={styles.divider} /> : null}
            {child}
          </React.Fragment>
        ))}
      </View>
    </View>
  );
}

type RowProps = {
  title: string;
  subtitle?: string;
  value?: string;
  icon?: IconName;
  onPress?: () => void;
  destructive?: boolean;
  accessory?: React.ReactNode;
  chevron?: boolean;
  disabled?: boolean;
};

export function ListRow({
  title,
  subtitle,
  value,
  icon,
  onPress,
  destructive,
  accessory,
  chevron,
  disabled,
}: RowProps) {
  const fg = destructive ? paper.danger : paper.textPrimary;
  const content = (
    <>
      {icon ? <Icon name={icon} color={destructive ? paper.danger : paper.textSecondary} /> : null}
      <View style={styles.rowText}>
        <Text variant="bodyStrong" color={fg} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="callout" color={paper.textSecondary} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {value ? (
        <Text variant="callout" color={paper.textSecondary} tabular>
          {value}
        </Text>
      ) : null}
      {accessory}
      {chevron ? <Icon name="chevronRight" size={20} color={paper.textTertiary} /> : null}
    </>
  );
  if (!onPress) {
    return <View style={styles.row}>{content}</View>;
  }
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={value ? `${title}, ${value}` : title}
      accessibilityHint={subtitle}
      accessibilityState={{ disabled: !!disabled }}
      android_ripple={{ color: paper.ripple }}
      style={({ pressed }) => [styles.row, pressed && styles.pressed, disabled && styles.disabled]}
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.sm },
  groupTitle: { paddingHorizontal: space.xs },
  group: {
    backgroundColor: paper.surface,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: paper.border,
    overflow: 'hidden',
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: paper.border,
    marginLeft: space.lg,
  },
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  rowText: { flex: 1, gap: 2 },
  pressed: { backgroundColor: paper.surfaceSunken },
  disabled: { opacity: 0.4 },
});
