import type { QRCodeErrorCorrectionLevel } from 'qrcode';
import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Switch, useWindowDimensions, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { Button } from '../components/Button';
import { Header } from '../components/Header';
import { Icon } from '../components/Icon';
import { Screen } from '../components/Screen';
import { SegmentedControl } from '../components/SegmentedControl';
import { useSnackbar } from '../components/Snackbar';
import { Text } from '../components/Text';
import { TextField } from '../components/TextField';
import {
  buildQrPayload,
  modulesToPath,
  parseQrPayload,
  QR_KIND_LABEL,
  qrFileName,
  qrTitle,
  type ContactFormat,
  type QrInput,
  type QrInputType,
  type WifiSecurity,
} from '../domain/qr';
import type { ScreenProps } from '../navigation/types';
import { describeNativeError } from '../services/imaging';
import { saveFile, shareFile } from '../services/platform';
import { QR_MARGIN, qrMatrix, renderQrPng, type QrMatrix } from '../services/qr';
import { layout, paper, radius, space } from '../theme';

type Level = Extract<QRCodeErrorCorrectionLevel, 'L' | 'M' | 'Q' | 'H'>;

const TYPES: { value: QrInputType; label: string }[] = [
  { value: 'text', label: 'Text' },
  { value: 'url', label: 'Link' },
  { value: 'wifi', label: 'Wi-Fi' },
  { value: 'contact', label: 'Contact' },
  { value: 'email', label: 'Email' },
  { value: 'phone', label: 'Phone' },
];

const SECURITY: { value: WifiSecurity; label: string }[] = [
  { value: 'WPA', label: 'WPA/WPA2/WPA3' },
  { value: 'WEP', label: 'WEP' },
  { value: 'nopass', label: 'None' },
];

const FORMATS: { value: ContactFormat; label: string }[] = [
  { value: 'vcard', label: 'vCard 3.0' },
  { value: 'mecard', label: 'MECARD' },
];

const LEVELS: { value: Level; label: string }[] = [
  { value: 'L', label: 'Low' },
  { value: 'M', label: 'Medium' },
  { value: 'Q', label: 'Quartile' },
  { value: 'H', label: 'High' },
];

const EMPTY = {
  text: '',
  url: '',
  ssid: '',
  security: 'WPA' as WifiSecurity,
  password: '',
  hidden: false,
  format: 'vcard' as ContactFormat,
  name: '',
  phone: '',
  email: '',
  org: '',
  to: '',
  subject: '',
  body: '',
  number: '',
};
type Form = typeof EMPTY;

function toInput(type: QrInputType, f: Form): QrInput {
  switch (type) {
    case 'text':
      return { type, text: f.text };
    case 'url':
      return { type, url: f.url };
    case 'wifi':
      return { type, ssid: f.ssid, security: f.security, password: f.password, hidden: f.hidden };
    case 'contact':
      return { type, format: f.format, name: f.name, phone: f.phone, email: f.email, org: f.org };
    case 'email':
      return { type, to: f.to, subject: f.subject, body: f.body };
    case 'phone':
      return { type, number: f.number };
  }
}

const fileHint = (type: QrInputType, f: Form) =>
  ({
    text: f.text.split(/\s+/).slice(0, 4).join(' '),
    url: f.url,
    wifi: f.ssid,
    contact: f.name,
    email: f.to,
    phone: f.number,
  }[type]);

/** Make a QR code for text, a link, Wi-Fi, a contact, an email or a phone number; save or share as PNG. */
export function QrGeneratorScreen({ navigation }: ScreenProps<'QrGenerator'>) {
  const snackbar = useSnackbar();
  const { width } = useWindowDimensions();
  const [type, setType] = useState<QrInputType>('text');
  const [form, setForm] = useState<Form>(EMPTY);
  const [level, setLevel] = useState<Level>('M');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState<'save' | 'share' | null>(null);
  const set =
    <K extends keyof Form>(k: K) =>
    (v: Form[K]) =>
      setForm(f => ({ ...f, [k]: v }));

  const result = useMemo(() => buildQrPayload(toInput(type, form)), [type, form]);
  const encoded = useMemo((): { matrix: QrMatrix; payload: string } | { error: string } | null => {
    if (!result.ok) {
      return null;
    }
    try {
      return { matrix: qrMatrix(result.payload, level), payload: result.payload };
    } catch {
      return {
        error: 'That’s too much content for one QR code. Shorten it or lower the error correction.',
      };
    }
  }, [result, level]);
  const matrix = encoded && 'matrix' in encoded ? encoded.matrix : null;
  const path = useMemo(() => (matrix ? modulesToPath(matrix.size, matrix.data) : ''), [matrix]);
  const decoded = encoded && 'payload' in encoded ? parseQrPayload(encoded.payload) : null;

  /** Errors only for fields the user has started filling in. */
  const err = (key: keyof Form & string) =>
    !result.ok && String(form[key]).length > 0 ? result.errors[key] : undefined;
  const formError =
    (!result.ok && result.errors.form) || (encoded && 'error' in encoded ? encoded.error : null);

  const exportPng = async (mode: 'save' | 'share') => {
    if (!matrix || busy) {
      return;
    }
    setBusy(mode);
    try {
      const png = await renderQrPng(matrix);
      if (mode === 'share') {
        await shareFile(png.uri, 'QR code', 'image/png');
      } else {
        const out = await saveFile(png.uri, qrFileName(type, fileHint(type, form)), 'image/png');
        if (out.status === 'saved') {
          snackbar.show({ message: `Saved ${out.displayName}`, bottomOffset: 72 });
        }
      }
    } catch (e) {
      snackbar.show({
        message: describeNativeError(
          e,
          mode === 'share' ? 'Sharing isn’t available right now.' : 'The image couldn’t be saved.',
        ),
        bottomOffset: 72,
      });
    } finally {
      setBusy(null);
    }
  };

  const previewSize = Math.min(width - 2 * layout.gutter - 2 * space.md, 280);
  const passwordToggle = (
    <Pressable
      onPress={() => setShowPassword(v => !v)}
      accessibilityRole="button"
      accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
      hitSlop={12}
      style={styles.toggle}
    >
      <Text variant="label" color={paper.accentText}>
        {showPassword ? 'Hide' : 'Show'}
      </Text>
    </Pressable>
  );

  return (
    <Screen
      scroll
      header={<Header title="Create QR code" onBack={() => navigation.goBack()} divider />}
      footer={
        <View style={styles.footerRow}>
          <Button
            label="Save PNG"
            icon="download"
            variant="secondary"
            disabled={!matrix || (busy !== null && busy !== 'save')}
            loading={busy === 'save'}
            onPress={() => exportPng('save')}
            style={styles.flex}
          />
          <Button
            label="Share"
            icon="share"
            disabled={!matrix || (busy !== null && busy !== 'share')}
            loading={busy === 'share'}
            onPress={() => exportPng('share')}
            style={styles.flex}
          />
        </View>
      }
    >
      <View style={styles.body}>
        <SegmentedControl
          label="QR code type"
          options={TYPES}
          value={type}
          onChange={setType}
          scrollable
        />

        {type === 'text' ? (
          <TextField
            label="Text"
            value={form.text}
            onChangeText={set('text')}
            placeholder="Anything you want to share"
            multiline
            textAlignVertical="top"
            error={err('text')}
          />
        ) : null}

        {type === 'url' ? (
          <TextField
            label="Web address"
            icon="link"
            value={form.url}
            onChangeText={set('url')}
            placeholder="example.com"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            error={err('url')}
          />
        ) : null}

        {type === 'wifi' ? (
          <>
            <TextField
              label="Network name (SSID)"
              icon="wifi"
              value={form.ssid}
              onChangeText={set('ssid')}
              autoCapitalize="none"
              autoCorrect={false}
              error={err('ssid')}
            />
            <View style={styles.group}>
              <Text variant="label">Security</Text>
              <SegmentedControl
                label="Security"
                options={SECURITY}
                value={form.security}
                onChange={set('security')}
                scrollable
              />
            </View>
            {form.security !== 'nopass' ? (
              <TextField
                label="Password"
                icon="lock"
                value={form.password}
                onChangeText={set('password')}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                accessory={passwordToggle}
                error={err('password')}
              />
            ) : null}
            <View style={styles.switchRow}>
              <View style={styles.flex}>
                <Text variant="bodyStrong">Hidden network</Text>
                <Text variant="caption" color={paper.textSecondary}>
                  Turn on if the network doesn’t broadcast its name.
                </Text>
              </View>
              <Switch
                value={form.hidden}
                onValueChange={set('hidden')}
                accessibilityLabel="Hidden network"
                trackColor={{ true: paper.accent, false: paper.borderStrong }}
                thumbColor={paper.surface}
              />
            </View>
          </>
        ) : null}

        {type === 'contact' ? (
          <>
            <TextField
              label="Name"
              icon="user"
              value={form.name}
              onChangeText={set('name')}
              autoCapitalize="words"
              autoComplete="name"
              error={err('name')}
            />
            <TextField
              label="Phone (optional)"
              icon="phone"
              value={form.phone}
              onChangeText={set('phone')}
              keyboardType="phone-pad"
              autoComplete="tel"
              error={err('phone')}
            />
            <TextField
              label="Email (optional)"
              icon="mail"
              value={form.email}
              onChangeText={set('email')}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              error={err('email')}
            />
            <TextField
              label="Organisation (optional)"
              value={form.org}
              onChangeText={set('org')}
              autoCapitalize="words"
            />
            <View style={styles.group}>
              <Text variant="label">Format</Text>
              <SegmentedControl
                label="Contact format"
                options={FORMATS}
                value={form.format}
                onChange={set('format')}
              />
              <Text variant="caption" color={paper.textSecondary}>
                vCard works with most phones; MECARD makes a smaller code.
              </Text>
            </View>
          </>
        ) : null}

        {type === 'email' ? (
          <>
            <TextField
              label="To"
              icon="mail"
              value={form.to}
              onChangeText={set('to')}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              error={err('to')}
            />
            <TextField
              label="Subject (optional)"
              value={form.subject}
              onChangeText={set('subject')}
            />
            <TextField
              label="Message (optional)"
              value={form.body}
              onChangeText={set('body')}
              multiline
              textAlignVertical="top"
            />
          </>
        ) : null}

        {type === 'phone' ? (
          <TextField
            label="Phone number"
            icon="phone"
            value={form.number}
            onChangeText={set('number')}
            keyboardType="phone-pad"
            autoComplete="tel"
            placeholder="+91 98765 43210"
            error={err('number')}
          />
        ) : null}

        <View style={styles.group}>
          <Text variant="label">Error correction</Text>
          <SegmentedControl
            label="Error correction"
            options={LEVELS}
            value={level}
            onChange={setLevel}
          />
          <Text variant="caption" color={paper.textSecondary}>
            Higher levels still scan when the code is scratched or partly covered, but are denser.
          </Text>
        </View>

        <View style={styles.previewCard}>
          {matrix ? (
            <View
              style={styles.qrBox}
              accessible
              accessibilityRole="image"
              accessibilityLabel={`QR code preview: ${
                decoded ? `${QR_KIND_LABEL[decoded.kind]}, ${qrTitle(decoded)}` : ''
              }`}
            >
              <Svg
                width={previewSize}
                height={previewSize}
                viewBox={`${-QR_MARGIN} ${-QR_MARGIN} ${matrix.size + 2 * QR_MARGIN} ${
                  matrix.size + 2 * QR_MARGIN
                }`}
              >
                <Rect
                  x={-QR_MARGIN}
                  y={-QR_MARGIN}
                  width={matrix.size + 2 * QR_MARGIN}
                  height={matrix.size + 2 * QR_MARGIN}
                  fill="#FFFFFF"
                />
                <Path d={path} fill="#000000" />
              </Svg>
            </View>
          ) : (
            <View
              style={[styles.placeholder, { width: previewSize, height: previewSize }]}
              accessibilityLabel="No QR code yet"
            >
              <Icon name="qr" size={40} color={paper.textDisabled} />
              <Text variant="callout" color={paper.textSecondary} align="center">
                {formError ?? 'Fill in the details to see your QR code.'}
              </Text>
            </View>
          )}
          {decoded ? (
            <Text variant="caption" color={paper.textSecondary} align="center" numberOfLines={2}>
              {QR_KIND_LABEL[decoded.kind]} ·{' '}
              {decoded.kind === 'wifi' ? decoded.ssid : qrTitle(decoded)}
            </Text>
          ) : null}
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  body: { gap: space.lg, paddingTop: space.lg },
  group: { gap: space.sm },
  toggle: {
    paddingLeft: space.sm,
    paddingVertical: space.xs,
    minHeight: 44,
    justifyContent: 'center',
  },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 48 },
  previewCard: {
    alignItems: 'center',
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.lg,
    backgroundColor: paper.surface,
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: paper.border,
  },
  qrBox: { borderRadius: radius.md, overflow: 'hidden', backgroundColor: '#FFFFFF' },
  placeholder: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.md,
    padding: space.xl,
    borderRadius: radius.md,
    backgroundColor: paper.surfaceSunken,
  },
  footerRow: { flexDirection: 'row', gap: space.sm },
});
