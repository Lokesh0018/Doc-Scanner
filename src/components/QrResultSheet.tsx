import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Linking,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  displayHost,
  formatLatLng,
  OPEN_LABEL,
  openTarget,
  parseQrPayload,
  QR_KIND_LABEL,
  qrTitle,
  shareableText,
  WIFI_SECURITY_LABEL,
  type QrContent,
  type QrKind,
} from '../domain/qr';
import { copyText } from '../services/platform';
import { layout, paper, radius, space } from '../theme';
import { Banner } from './Banner';
import { BottomSheet } from './BottomSheet';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { Icon, type IconName } from './Icon';
import { IconButton } from './IconButton';
import { Text } from './Text';

export const QR_KIND_ICON: Record<QrKind, IconName> = {
  url: 'link',
  wifi: 'wifi',
  contact: 'user',
  email: 'mail',
  phone: 'phone',
  sms: 'message',
  geo: 'mapPin',
  text: 'text',
};

type Props = {
  /** Decoded payload; the sheet is shown while non-null. */
  raw: string | null;
  onClose: () => void;
  /** Scanner only: adds "Scan again" (closing the sheet also resumes scanning). */
  onScanAgain?: () => void;
};

/**
 * Explains a scanned QR code by type (link, Wi-Fi, contact, …) with Copy / Share / Open.
 * Links are never opened automatically: "Open link" always asks first and names the real host.
 */
export function QrResultSheet({ raw, onClose, onScanAgain }: Props) {
  // Keep the last payload while the sheet animates out.
  const [shown, setShown] = useState(raw);
  useEffect(() => {
    if (raw !== null) {
      setShown(raw);
    }
  }, [raw]);
  const content = useMemo(() => (shown === null ? null : parseQrPayload(shown)), [shown]);
  const { height } = useWindowDimensions();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [notice, setNotice] = useState<{ message: string; ok: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setShowPassword(false);
    setNotice(null);
    setConfirmOpen(false);
  }, [raw]);
  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current);
      }
    },
    [],
  );

  // The app-wide snackbar sits under this modal, so feedback is shown inside the sheet.
  const flash = (message: string, ok = true) => {
    setNotice({ message, ok });
    AccessibilityInfo.announceForAccessibility(message);
    if (timer.current) {
      clearTimeout(timer.current);
    }
    timer.current = setTimeout(() => setNotice(null), 2500);
  };

  const copy = async (text: string, what = 'Copied', sensitive = false) => {
    try {
      await copyText(text, sensitive);
      flash(what);
    } catch {
      flash('Couldn’t copy to the clipboard.', false);
    }
  };

  const target = content ? openTarget(content) : null;
  const open = async () => {
    if (!target) {
      return;
    }
    try {
      await Linking.openURL(target);
    } catch {
      flash('No app on this phone can open this.', false);
    }
  };

  const share = () => {
    if (content && shown !== null) {
      Share.share({ message: shareableText(content, shown) }).catch(() =>
        flash('Sharing isn’t available right now.', false),
      );
    }
  };

  return (
    <BottomSheet visible={raw !== null} onClose={onClose}>
      {content && shown !== null ? (
        <>
          <ScrollView
            style={{ maxHeight: height * 0.55 }}
            contentContainerStyle={styles.body}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.kindRow}>
              <View style={styles.kindBadge}>
                <Icon name={QR_KIND_ICON[content.kind]} size={20} color={paper.accentText} />
              </View>
              <Text variant="overline" color={paper.textSecondary}>
                {QR_KIND_LABEL[content.kind]}
              </Text>
            </View>
            {content.kind !== 'text' ? (
              <Text variant="title" accessibilityRole="header" numberOfLines={3} selectable>
                {qrTitle(content)}
              </Text>
            ) : null}
            <Details
              content={content}
              raw={shown}
              showPassword={showPassword}
              onTogglePassword={() => setShowPassword(v => !v)}
              onCopy={copy}
            />
          </ScrollView>
          {notice ? (
            <View style={styles.notice} accessibilityLiveRegion="polite">
              <Icon
                name={notice.ok ? 'check' : 'alert'}
                size={18}
                color={notice.ok ? paper.success : paper.danger}
              />
              <Text variant="label" color={notice.ok ? paper.success : paper.danger}>
                {notice.message}
              </Text>
            </View>
          ) : null}
          <View style={styles.actions}>
            {target ? (
              <Button
                label={OPEN_LABEL[content.kind] ?? 'Open'}
                icon="open"
                onPress={() => (content.kind === 'url' ? setConfirmOpen(true) : open())}
              />
            ) : null}
            <View style={styles.row}>
              <Button
                label="Copy"
                icon="copy"
                variant="secondary"
                style={styles.flex}
                onPress={() =>
                  copy(shareableText(content, shown), 'Copied', content.kind === 'wifi')
                }
              />
              <Button
                label="Share"
                icon="share"
                variant="secondary"
                style={styles.flex}
                onPress={share}
              />
            </View>
            {onScanAgain ? (
              <Button label="Scan again" icon="scan" variant="ghost" onPress={onScanAgain} />
            ) : null}
          </View>
          {content.kind === 'url' ? (
            <Dialog
              visible={confirmOpen}
              title={`Open ${displayHost(content.host)}?`}
              message={[
                content.url,
                ...content.warnings,
                'Only open links from sources you trust.',
              ].join('\n\n')}
              confirmLabel="Open link"
              onCancel={() => setConfirmOpen(false)}
              onConfirm={() => {
                setConfirmOpen(false);
                open();
              }}
            />
          ) : null}
        </>
      ) : null}
    </BottomSheet>
  );
}

function Details({
  content: c,
  raw,
  showPassword,
  onTogglePassword,
  onCopy,
}: {
  content: QrContent;
  raw: string;
  showPassword: boolean;
  onTogglePassword: () => void;
  onCopy: (text: string, what?: string, sensitive?: boolean) => void;
}) {
  switch (c.kind) {
    case 'url':
      return (
        <View style={styles.details}>
          <Text variant="callout" color={paper.textSecondary} numberOfLines={4} selectable>
            {c.url}
          </Text>
          {c.warnings.length ? (
            <Banner tone="warning" title="Check before opening" message={c.warnings.join(' ')} />
          ) : null}
        </View>
      );
    case 'wifi':
      return (
        <View style={styles.details}>
          <Field label="Security" value={WIFI_SECURITY_LABEL[c.security]} />
          {c.hidden ? <Field label="Hidden network" value="Yes" /> : null}
          {c.security !== 'nopass' ? (
            <>
              <View style={styles.field}>
                <View style={styles.flex}>
                  <Text variant="caption" color={paper.textSecondary}>
                    Password
                  </Text>
                  <Text
                    variant="bodyStrong"
                    selectable={showPassword}
                    accessibilityLabel={showPassword ? `Password ${c.password}` : 'Password hidden'}
                  >
                    {c.password
                      ? showPassword
                        ? c.password
                        : '•'.repeat(Math.min(12, c.password.length))
                      : 'None'}
                  </Text>
                </View>
                {c.password ? (
                  <Pressable
                    onPress={onTogglePassword}
                    accessibilityRole="button"
                    accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                    style={styles.toggle}
                  >
                    <Text variant="label" color={paper.accentText}>
                      {showPassword ? 'Hide' : 'Show'}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
              {c.password ? (
                <Button
                  label="Copy password"
                  icon="copy"
                  variant="secondary"
                  size="sm"
                  onPress={() => onCopy(c.password, 'Password copied', true)}
                  style={styles.start}
                />
              ) : null}
            </>
          ) : null}
          <Text variant="caption" color={paper.textSecondary}>
            To join, open Wi-Fi settings, choose {c.ssid}, and paste the password.
          </Text>
        </View>
      );
    case 'contact':
      return (
        <View style={styles.details}>
          {c.org && c.org !== c.name ? <Field label="Organisation" value={c.org} /> : null}
          {c.phones.map((p, i) => (
            <Field key={`p${i}`} label="Phone" value={p} onCopy={() => onCopy(p)} />
          ))}
          {c.emails.map((e, i) => (
            <Field key={`e${i}`} label="Email" value={e} onCopy={() => onCopy(e)} />
          ))}
          {c.urls.map((u, i) => (
            <Field key={`u${i}`} label="Website" value={u} />
          ))}
          {c.address ? <Field label="Address" value={c.address} /> : null}
          {c.note ? <Field label="Note" value={c.note} /> : null}
        </View>
      );
    case 'email':
      return (
        <View style={styles.details}>
          {c.subject ? <Field label="Subject" value={c.subject} /> : null}
          {c.body ? <Field label="Message" value={c.body} /> : null}
        </View>
      );
    case 'sms':
      return c.body ? (
        <View style={styles.details}>
          <Field label="Message" value={c.body} />
        </View>
      ) : null;
    case 'geo':
      return (
        <View style={styles.details}>
          {c.label ? <Field label="Coordinates" value={formatLatLng(c.lat, c.lng)} /> : null}
        </View>
      );
    case 'text':
      return (
        <View style={[styles.details, styles.textBox]}>
          <Text variant="body" selectable>
            {raw}
          </Text>
        </View>
      );
    default:
      return null;
  }
}

function Field({ label, value, onCopy }: { label: string; value: string; onCopy?: () => void }) {
  return (
    <View style={styles.field}>
      <View style={styles.flex}>
        <Text variant="caption" color={paper.textSecondary}>
          {label}
        </Text>
        <Text variant="body" selectable>
          {value}
        </Text>
      </View>
      {onCopy ? (
        <IconButton icon="copy" label={`Copy ${label.toLowerCase()}`} onPress={onCopy} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  body: { paddingHorizontal: layout.gutter, gap: space.md, paddingBottom: space.md },
  kindRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  kindBadge: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: paper.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  details: { gap: space.md },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 44,
    paddingVertical: space.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: paper.border,
  },
  toggle: {
    minWidth: 48,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  start: { alignSelf: 'flex-start' },
  textBox: {
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: paper.surfaceSunken,
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: layout.gutter,
    paddingBottom: space.sm,
  },
  actions: { paddingHorizontal: layout.gutter, gap: space.sm, paddingTop: space.xs },
  row: { flexDirection: 'row', gap: space.sm },
});
