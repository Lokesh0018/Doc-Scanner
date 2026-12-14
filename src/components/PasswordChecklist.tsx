import React from 'react';
import { StyleSheet, View } from 'react-native';
import { paper, space } from '../theme';
import { Icon } from './Icon';
import { Text } from './Text';

/** Live password rules (same as the server: 8–128 characters, a letter and a number). Icon + text, never colour alone. */
export function PasswordChecklist({ password }: { password: string }) {
  const rules = [
    { ok: password.length >= 8 && password.length <= 128, text: '8+ characters' },
    { ok: /[A-Za-z]/.test(password), text: 'A letter' },
    { ok: /[0-9]/.test(password), text: 'A number' },
  ];
  const met = rules.filter(r => r.ok).length;
  const fill = met === 3 ? paper.success : paper.accent;
  return (
    <View style={styles.root} accessibilityLiveRegion="polite">
      <View style={styles.bars} importantForAccessibility="no-hide-descendants">
        {rules.map((_, i) => (
          <View key={i} style={[styles.bar, { backgroundColor: i < met ? fill : paper.border }]} />
        ))}
      </View>
      <View style={styles.list}>
        {rules.map(r => (
          <View
            key={r.text}
            style={styles.item}
            accessible
            accessibilityLabel={`${r.text}, ${r.ok ? 'done' : 'needed'}`}
          >
            <Icon
              name={r.ok ? 'check' : 'plus'}
              size={14}
              strokeWidth={2.25}
              color={r.ok ? paper.success : paper.textTertiary}
            />
            <Text variant="caption" color={r.ok ? paper.success : paper.textSecondary}>
              {r.text}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: space.sm, marginTop: 2 },
  bars: { flexDirection: 'row', gap: 4 },
  bar: { flex: 1, height: 3, borderRadius: 2 },
  list: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.md, rowGap: 2 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
