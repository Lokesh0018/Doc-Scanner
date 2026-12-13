import React from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { elevation, paper, radius, space } from '../theme';
import { Button } from './Button';
import { Text } from './Text';

type Props = {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

/** Confirmation dialog — used only for destructive, non-undoable actions (DESIGN_SPEC §6). */
export function Dialog({
  visible,
  title,
  message,
  confirmLabel,
  cancelLabel = 'Cancel',
  destructive,
  onConfirm,
  onCancel,
}: Props) {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onCancel}
      statusBarTranslucent
    >
      <Pressable style={styles.scrim} onPress={onCancel} accessibilityLabel="Dismiss dialog">
        <Pressable style={styles.card} accessibilityViewIsModal onPress={() => {}}>
          <Text variant="headline" accessibilityRole="header">
            {title}
          </Text>
          <Text variant="callout" color={paper.textSecondary}>
            {message}
          </Text>
          <View style={styles.actions}>
            <Button label={cancelLabel} variant="ghost" size="sm" onPress={onCancel} />
            <Button
              label={confirmLabel}
              variant={destructive ? 'danger' : 'primary'}
              size="sm"
              onPress={onConfirm}
            />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    backgroundColor: paper.scrim,
    alignItems: 'center',
    justifyContent: 'center',
    padding: space.xxl,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: paper.surface,
    borderRadius: radius.lg,
    padding: space.xxl,
    gap: space.sm,
    ...elevation.e3,
  },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: space.sm, marginTop: space.md },
});
