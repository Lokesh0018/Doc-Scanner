import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useCloud } from '../app/CloudProvider';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { Header } from '../components/Header';
import { Screen } from '../components/Screen';
import { useSnackbar } from '../components/Snackbar';
import { Text } from '../components/Text';
import { TextField } from '../components/TextField';
import { authErrorText, passwordProblem } from '../domain/account';
import type { ScreenProps } from '../navigation/types';
import { CloudError } from '../services/cloud';
import { paper, space } from '../theme';

/** Change the signed-in account's password. Other devices of the account are signed out. */
export function ChangePasswordScreen({ navigation }: ScreenProps<'ChangePassword'>) {
  const cloud = useCloud();
  const snackbar = useSnackbar();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const problem = next ? passwordProblem(next) : null;
  const mismatch = confirm && confirm !== next ? 'Passwords don’t match.' : null;
  const sameAsCurrent =
    next && next === current ? 'Choose a password you haven’t used here.' : null;
  const canSave = !!current && !!next && !problem && !sameAsCurrent && confirm === next;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await cloud.changePassword(current, next);
      setCurrent('');
      setNext('');
      setConfirm('');
      snackbar.show({ message: 'Password changed. Your other devices were signed out.' });
      navigation.goBack();
    } catch (e) {
      setError(
        e instanceof CloudError
          ? e.code === 'INVALID_CREDENTIALS'
            ? 'Your current password isn’t right.'
            : authErrorText(e.code, e.message)
          : 'Something went wrong. Try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  const toggle = (
    <Pressable
      onPress={() => setShow(v => !v)}
      accessibilityRole="button"
      accessibilityLabel={show ? 'Hide passwords' : 'Show passwords'}
      hitSlop={12}
      style={styles.toggle}
    >
      <Text variant="label" color={paper.accentText}>
        {show ? 'Hide' : 'Show'}
      </Text>
    </Pressable>
  );

  return (
    <Screen
      scroll
      header={
        <Header
          title="Change password"
          subtitle={cloud.connection?.user?.email}
          onBack={() => navigation.goBack()}
        />
      }
    >
      <View style={styles.body}>
        <Text variant="callout" color={paper.textSecondary}>
          This phone stays signed in. Your other phones and browsers are signed out and need the new
          password.
        </Text>
        <TextField
          label="Current password"
          value={current}
          onChangeText={setCurrent}
          secureTextEntry={!show}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="password"
          textContentType="password"
          accessory={toggle}
          autoFocus
        />
        <TextField
          label="New password"
          value={next}
          onChangeText={setNext}
          secureTextEntry={!show}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="new-password"
          textContentType="newPassword"
          error={problem ?? sameAsCurrent ?? undefined}
        />
        {!next ? (
          <Text variant="caption" color={paper.textSecondary}>
            8–128 characters, with letters and at least one number.
          </Text>
        ) : null}
        <TextField
          label="Confirm new password"
          value={confirm}
          onChangeText={setConfirm}
          secureTextEntry={!show}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="new-password"
          textContentType="newPassword"
          error={mismatch ?? undefined}
          returnKeyType="done"
          onSubmitEditing={() => canSave && save()}
        />
        {error ? <Banner tone="danger" message={error} /> : null}
        <Button
          label="Change password"
          size="lg"
          loading={busy}
          disabled={!canSave}
          onPress={save}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.lg },
  toggle: { paddingLeft: space.sm, paddingVertical: space.xs },
});
