/**
 * QR payloads: parse what a scanned code means (link, Wi-Fi, contact, …) and build well-formed,
 * correctly escaped payloads for the generator. Pure — no React Native imports — so it is unit-tested.
 */

export type WifiSecurity = 'WPA' | 'WEP' | 'nopass';
export type ContactFormat = 'mecard' | 'vcard';

export type QrContent =
  | {
      kind: 'url';
      /** Normalised (lower-case scheme) — what "Open link" opens. */
      url: string;
      scheme: 'http' | 'https';
      /** Lower-case host the link really goes to (after any user-info trick). */
      host: string;
      /** Reasons to look twice before opening (shown with the confirmation). */
      warnings: string[];
    }
  | { kind: 'wifi'; ssid: string; security: WifiSecurity; password: string; hidden: boolean }
  | {
      kind: 'contact';
      format: ContactFormat;
      name: string;
      phones: string[];
      emails: string[];
      org: string;
      urls: string[];
      address: string;
      note: string;
    }
  | { kind: 'email'; to: string; subject: string; body: string }
  | { kind: 'phone'; number: string }
  | { kind: 'sms'; number: string; body: string }
  | { kind: 'geo'; lat: number; lng: number; label: string }
  | { kind: 'text'; text: string };

export type QrKind = QrContent['kind'];

// ---------------------------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------------------------

/** Classifies a decoded QR string. Anything unrecognised (or malformed) is plain text. */
export function parseQrPayload(raw: string): QrContent {
  const s = raw.trim();
  return (
    (/^WIFI:/i.test(s) && parseWifi(s)) ||
    (/^MECARD:/i.test(s) && parseMecard(s)) ||
    (/^BEGIN:VCARD/i.test(s) && parseVcard(s)) ||
    (/^MATMSG:/i.test(s) && parseMatmsg(s)) ||
    (/^mailto:/i.test(s) && parseMailto(s)) ||
    (/^tel:/i.test(s) && parsePhone(s)) ||
    (/^(sms|smsto|mms|mmsto):/i.test(s) && parseSms(s)) ||
    (/^geo:/i.test(s) && parseGeo(s)) ||
    parseUrl(s) || { kind: 'text', text: raw }
  );
}

type Field = { key: string; value: string; /** value split on unescaped commas */ parts: string[] };

/**
 * Splits `K:v;K:v;;` bodies (Wi-Fi, MECARD, MATMSG). A backslash escapes the next character;
 * a value wrapped in unescaped double quotes has them removed (Wi-Fi convention).
 */
export function splitFields(body: string): Field[] {
  const out: Field[] = [];
  let key = '';
  let chars: { c: string; esc: boolean }[] = [];
  let inKey = true;
  const flush = () => {
    const k = key.trim().toUpperCase();
    if (!inKey && k) {
      let cs = chars;
      if (
        cs.length >= 2 &&
        cs[0].c === '"' &&
        !cs[0].esc &&
        cs[cs.length - 1].c === '"' &&
        !cs[cs.length - 1].esc
      ) {
        cs = cs.slice(1, -1);
      }
      const parts: string[] = [''];
      cs.forEach(({ c, esc }) => {
        if (c === ',' && !esc) {
          parts.push('');
        } else {
          parts[parts.length - 1] += c;
        }
      });
      out.push({ key: k, value: cs.map(x => x.c).join(''), parts });
    }
    key = '';
    chars = [];
    inKey = true;
  };
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '\\' && i + 1 < body.length) {
      i++;
      if (inKey) {
        key += body[i];
      } else {
        chars.push({ c: body[i], esc: true });
      }
    } else if (ch === ';') {
      flush();
    } else if (inKey && ch === ':') {
      inKey = false;
    } else if (inKey) {
      key += ch;
    } else {
      chars.push({ c: ch, esc: false });
    }
  }
  flush();
  return out;
}

const first = (fields: Field[], key: string) => fields.find(f => f.key === key);
const all = (fields: Field[], key: string) =>
  fields
    .filter(f => f.key === key)
    .map(f => f.value.trim())
    .filter(Boolean);

function parseWifi(s: string): QrContent | null {
  const f = splitFields(s.slice(5));
  const ssid = first(f, 'S')?.value ?? '';
  if (!ssid) {
    return null;
  }
  const password = first(f, 'P')?.value ?? '';
  const t = (first(f, 'T')?.value ?? '').trim().toUpperCase();
  const security: WifiSecurity =
    t === 'WEP'
      ? 'WEP'
      : t === 'NOPASS' || t === 'NONE' || t === 'OPEN'
      ? 'nopass'
      : t === ''
      ? password
        ? 'WPA'
        : 'nopass'
      : 'WPA';
  const hidden = /^(true|1|yes)$/i.test((first(f, 'H')?.value ?? '').trim());
  return { kind: 'wifi', ssid, security, password: security === 'nopass' ? '' : password, hidden };
}

function parseMecard(s: string): QrContent | null {
  const f = splitFields(s.slice(7));
  const n = first(f, 'N');
  // MECARD N is "Last,First".
  const name = n
    ? n.parts.length >= 2
      ? `${n.parts.slice(1).join(' ').trim()} ${n.parts[0].trim()}`.trim()
      : n.value.trim()
    : '';
  const contact = {
    kind: 'contact' as const,
    format: 'mecard' as const,
    name: name || first(f, 'NICKNAME')?.value.trim() || '',
    phones: all(f, 'TEL'),
    emails: all(f, 'EMAIL'),
    org: first(f, 'ORG')?.value.trim() ?? '',
    urls: all(f, 'URL'),
    address:
      first(f, 'ADR')
        ?.parts.map(p => p.trim())
        .filter(Boolean)
        .join(', ') ?? '',
    note: first(f, 'NOTE')?.value.trim() ?? '',
  };
  return contact.name || contact.phones.length || contact.emails.length ? contact : null;
}

/** Splits a vCard value on unescaped `sep` and unescapes `\n \, \; \\`. */
function splitVcardValue(value: string, sep: ';' | ','): string[] {
  const parts: string[] = [''];
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === '\\' && i + 1 < value.length) {
      const nx = value[++i];
      parts[parts.length - 1] += nx === 'n' || nx === 'N' ? '\n' : nx;
    } else if (ch === sep) {
      parts.push('');
    } else {
      parts[parts.length - 1] += ch;
    }
  }
  return parts;
}

const unescapeVcard = (value: string) => splitVcardValue(value, ';').join(';');

function parseVcard(s: string): QrContent | null {
  const lines = s
    .replace(/\r\n?/g, '\n')
    .replace(/\n[ \t]/g, '') // unfold continuation lines
    .split('\n');
  let fn = '';
  let structured = '';
  let org = '';
  let address = '';
  let note = '';
  const phones: string[] = [];
  const emails: string[] = [];
  const urls: string[] = [];
  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon <= 0) {
      continue;
    }
    const prop = (line.slice(0, colon).split(';')[0].split('.').pop() ?? '').toUpperCase();
    const value = line.slice(colon + 1);
    switch (prop) {
      case 'FN':
        fn = unescapeVcard(value).trim();
        break;
      case 'N': {
        const [family = '', given = '', extra = '', prefix = '', suffix = ''] = splitVcardValue(
          value,
          ';',
        ).map(p => p.trim());
        structured = [prefix, given, extra, family, suffix].filter(Boolean).join(' ');
        break;
      }
      case 'TEL': {
        const t = unescapeVcard(value).replace(/^tel:/i, '').trim();
        if (t) {
          phones.push(t);
        }
        break;
      }
      case 'EMAIL': {
        const e = unescapeVcard(value).trim();
        if (e) {
          emails.push(e);
        }
        break;
      }
      case 'URL': {
        const u = unescapeVcard(value).trim();
        if (u) {
          urls.push(u);
        }
        break;
      }
      case 'ORG':
        org = splitVcardValue(value, ';')
          .map(p => p.trim())
          .filter(Boolean)
          .join(', ');
        break;
      case 'ADR':
        address = splitVcardValue(value, ';')
          .map(p => p.trim())
          .filter(Boolean)
          .join(', ');
        break;
      case 'NOTE':
        note = unescapeVcard(value).trim();
        break;
    }
  }
  const name = fn || structured;
  if (!name && !phones.length && !emails.length && !org) {
    return null;
  }
  return { kind: 'contact', format: 'vcard', name, phones, emails, org, urls, address, note };
}

/** Percent-decoding that never throws on malformed input. `+` stays `+` (RFC 6068 / 3966). */
function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function parseQuery(q: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  (q ?? '').split('&').forEach(pair => {
    if (!pair) {
      return;
    }
    const eq = pair.indexOf('=');
    const k = safeDecode(eq < 0 ? pair : pair.slice(0, eq)).toLowerCase();
    const v = eq < 0 ? '' : safeDecode(pair.slice(eq + 1));
    if (!(k in out)) {
      out[k] = v;
    }
  });
  return out;
}

function parseMailto(s: string): QrContent | null {
  const rest = s.slice(7);
  const q = rest.indexOf('?');
  const params = parseQuery(q < 0 ? undefined : rest.slice(q + 1));
  const to = [safeDecode(q < 0 ? rest : rest.slice(0, q)), params.to ?? '']
    .map(x => x.trim())
    .filter(Boolean)
    .join(', ');
  return { kind: 'email', to, subject: params.subject ?? '', body: params.body ?? '' };
}

function parseMatmsg(s: string): QrContent | null {
  const f = splitFields(s.slice(7));
  const to = first(f, 'TO')?.value.trim() ?? '';
  if (!to) {
    return null;
  }
  return {
    kind: 'email',
    to,
    subject: first(f, 'SUB')?.value ?? '',
    body: first(f, 'BODY')?.value ?? '',
  };
}

const hasDigits = (s: string) => (s.match(/\d/g) ?? []).length >= 3;

function parsePhone(s: string): QrContent | null {
  const number = safeDecode(s.slice(4)).split(';')[0].trim();
  return hasDigits(number) ? { kind: 'phone', number } : null;
}

function parseSms(s: string): QrContent | null {
  const colon = s.indexOf(':');
  const scheme = s.slice(0, colon).toLowerCase();
  const rest = s.slice(colon + 1);
  let number: string;
  let body: string;
  if (scheme === 'smsto' || scheme === 'mmsto') {
    // SMSTO:+123:message
    const c = rest.indexOf(':');
    number = c < 0 ? rest : rest.slice(0, c);
    body = c < 0 ? '' : rest.slice(c + 1);
  } else {
    // sms:+123?body=message (RFC 5724; some writers use ";?body=")
    const q = rest.indexOf('?');
    number = safeDecode(q < 0 ? rest : rest.slice(0, q));
    body = parseQuery(q < 0 ? undefined : rest.slice(q + 1)).body ?? '';
  }
  number = number.split(';')[0].split(',')[0].trim();
  return hasDigits(number) ? { kind: 'sms', number, body } : null;
}

function parseGeo(s: string): QrContent | null {
  const m =
    /^geo:\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)(?:,[^;?]*)?(?:;[^?]*)?(?:\?(.*))?$/i.exec(s);
  if (!m) {
    return null;
  }
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) {
    return null;
  }
  const q = parseQuery(m[3]).q ?? '';
  const paren = /\(([^)]*)\)\s*$/.exec(q);
  const label = (paren ? paren[1] : /^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/.test(q) ? '' : q).trim();
  return { kind: 'geo', lat, lng, label };
}

const URL_RE =
  /^(https?):\/\/(?:([^/?#@\s]*)@)?(\[[0-9a-f:.]+\]|[^/?#:\s]+)(?::(\d{1,5}))?([/?#]\S*)?$/i;
const IPV4_RE = /^\d{1,3}(\.\d{1,3}){3}$/;

/** Host shape check shared by the scanner and the generator. */
function validHost(host: string): boolean {
  if (host.startsWith('[')) {
    return true; // IPv6 literal (bracket content already restricted by URL_RE)
  }
  if (IPV4_RE.test(host)) {
    return host.split('.').every(n => Number(n) <= 255);
  }
  if (host === 'localhost') {
    return true;
  }
  const labels = host.replace(/\.$/, '').split('.');
  return (
    labels.length >= 2 &&
    labels.every(l => /^[a-z0-9¡-￿](?:[a-z0-9¡-￿-]{0,61}[a-z0-9¡-￿])?$/i.test(l))
  );
}

/** Recognises http(s) links and bare `www.` hosts; other schemes are never opened as links. */
export function parseUrl(input: string): Extract<QrContent, { kind: 'url' }> | null {
  let s = input.trim();
  if (/^www\.[^\s]+$/i.test(s)) {
    s = `https://${s}`;
  }
  const m = URL_RE.exec(s);
  if (!m) {
    return null;
  }
  const scheme = m[1].toLowerCase() as 'http' | 'https';
  const host = m[3].toLowerCase().replace(/\.$/, '');
  if (!validHost(host) || (m[4] && Number(m[4]) > 65535)) {
    return null;
  }
  const warnings: string[] = [];
  if (m[2] !== undefined) {
    warnings.push(`The address hides where it goes. It really opens ${host}.`);
  }
  if (/[\u0080-￿]/.test(host) || /(^|\.)xn--/.test(host)) {
    warnings.push('The address uses international characters that can imitate other sites.');
  }
  if (IPV4_RE.test(host) || host.startsWith('[')) {
    warnings.push('The link points to a numeric IP address, not a named website.');
  }
  if (scheme === 'http') {
    warnings.push('The connection isn’t encrypted (http).');
  }
  return { kind: 'url', url: `${scheme}${s.slice(m[1].length)}`, scheme, host, warnings };
}

// ---------------------------------------------------------------------------------------------
// Presentation helpers
// ---------------------------------------------------------------------------------------------

export const QR_KIND_LABEL: Record<QrKind, string> = {
  url: 'Link',
  wifi: 'Wi-Fi network',
  contact: 'Contact',
  email: 'Email',
  phone: 'Phone number',
  sms: 'Text message',
  geo: 'Location',
  text: 'Text',
};

export const WIFI_SECURITY_LABEL: Record<WifiSecurity, string> = {
  WPA: 'WPA/WPA2/WPA3',
  WEP: 'WEP (outdated)',
  nopass: 'None (open network)',
};

/** Host shown prominently for links, without a leading "www.". */
export const displayHost = (host: string) => host.replace(/^www\./, '');

const firstLine = (s: string, max = 80) => {
  const line = s.trim().split(/\r?\n/)[0] ?? '';
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/** One-line title for the result sheet and the history list. */
export function qrTitle(c: QrContent): string {
  switch (c.kind) {
    case 'url':
      return displayHost(c.host);
    case 'wifi':
      return c.ssid;
    case 'contact':
      return c.name || c.org || c.phones[0] || c.emails[0] || 'Contact';
    case 'email':
      return c.to || 'Email';
    case 'phone':
    case 'sms':
      return c.number;
    case 'geo':
      return c.label || formatLatLng(c.lat, c.lng);
    case 'text':
      return firstLine(c.text) || 'Empty text';
  }
}

export const formatLatLng = (lat: number, lng: number) =>
  `${Number(lat.toFixed(6))}, ${Number(lng.toFixed(6))}`;

/**
 * URI for the result sheet's "Open" action, or null when there is nothing safe to open.
 * Links are never opened without the user confirming first (enforced by the UI).
 */
export function openTarget(c: QrContent): string | null {
  switch (c.kind) {
    case 'url':
      return c.url;
    case 'email': {
      const q = [
        c.subject ? `subject=${encodeURIComponent(c.subject)}` : '',
        c.body ? `body=${encodeURIComponent(c.body)}` : '',
      ].filter(Boolean);
      return c.to || q.length ? `mailto:${c.to}${q.length ? `?${q.join('&')}` : ''}` : null;
    }
    case 'phone':
      return `tel:${cleanPhone(c.number)}`;
    case 'sms':
      return `sms:${cleanPhone(c.number)}${c.body ? `?body=${encodeURIComponent(c.body)}` : ''}`;
    case 'geo': {
      const ll = `${c.lat},${c.lng}`;
      return `geo:${ll}?q=${ll}${c.label ? encodeURIComponent(`(${c.label})`) : ''}`;
    }
    default:
      return null;
  }
}

export const OPEN_LABEL: Partial<Record<QrKind, string>> = {
  url: 'Open link',
  email: 'Write email',
  phone: 'Call',
  sms: 'Send text',
  geo: 'Open in maps',
};

/** Human text to share/copy for a scan: the payload itself for most types. */
export function shareableText(c: QrContent, raw: string): string {
  switch (c.kind) {
    case 'url':
      return c.url;
    case 'wifi':
      return [
        `Wi-Fi: ${c.ssid}`,
        `Security: ${WIFI_SECURITY_LABEL[c.security]}`,
        c.password ? `Password: ${c.password}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    case 'contact':
      return [c.name, c.org, ...c.phones, ...c.emails, ...c.urls, c.address]
        .filter(Boolean)
        .join('\n');
    case 'phone':
    case 'sms':
      return c.number;
    case 'email':
      return c.to;
    case 'geo':
      return formatLatLng(c.lat, c.lng);
    default:
      return raw;
  }
}

// ---------------------------------------------------------------------------------------------
// Building (generator)
// ---------------------------------------------------------------------------------------------

/** Escapes `\ ; , : "` for Wi-Fi and MECARD fields. */
export const escapeMeField = (s: string) => s.replace(/([\\;,:"])/g, '\\$1');

/** vCard 3.0 text escaping (RFC 2426 §4): backslash, comma, semicolon, newline. */
export const escapeVcard = (s: string) =>
  s
    .replace(/\\/g, '\\\\')
    .replace(/\r\n?|\n/g, '\\n')
    .replace(/([,;])/g, '\\$1');

/** Strips spaces, dashes, dots and brackets; keeps a leading +. */
export const cleanPhone = (s: string) => s.replace(/[\s().\-/]/g, '');

const PHONE_RE = /^\+?\d{3,15}$/;
const EMAIL_RE = /^[^\s@?&/\\,;:<>"]+@[^\s@?&/\\,;:<>"]+\.[^\s@?&/\\,;:<>"]+$/;
export const looksLikePhone = (s: string) => PHONE_RE.test(cleanPhone(s));
export const looksLikeEmailAddress = (s: string) => EMAIL_RE.test(s.trim());

const utf8Length = (s: string) => {
  let n = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0;
    n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return n;
};

export type QrInput =
  | { type: 'text'; text: string }
  | { type: 'url'; url: string }
  | { type: 'wifi'; ssid: string; security: WifiSecurity; password: string; hidden: boolean }
  | {
      type: 'contact';
      format: ContactFormat;
      name: string;
      phone: string;
      email: string;
      org: string;
    }
  | { type: 'email'; to: string; subject: string; body: string }
  | { type: 'phone'; number: string };

export type QrInputType = QrInput['type'];

export type BuildResult =
  | { ok: true; payload: string }
  | { ok: false; errors: Record<string, string> };

/** Longest payload the generator accepts (fits a version-40 code at level M in byte mode). */
export const MAX_PAYLOAD_BYTES = 2331;

/** Adds https:// when the user typed a bare host; returns null when it isn't a valid web address. */
export function normalizeUrlInput(input: string): string | null {
  const s = input.trim();
  if (!s) {
    return null;
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`;
  return parseUrl(withScheme)?.url ?? null;
}

function wifiPasswordProblem(security: WifiSecurity, pw: string): string | null {
  if (security === 'nopass') {
    return null;
  }
  if (!pw) {
    return 'Enter the network password.';
  }
  if (security === 'WPA') {
    if (/^[0-9a-f]{64}$/i.test(pw)) {
      return null;
    }
    if (!/^[ -~]*$/.test(pw)) {
      return 'WPA passwords use standard keyboard characters only.';
    }
    return pw.length < 8 || pw.length > 63 ? 'WPA passwords are 8–63 characters.' : null;
  }
  // WEP: 5/13 ASCII characters or 10/26 hex digits.
  const ok =
    (/^[ -~]+$/.test(pw) && (pw.length === 5 || pw.length === 13)) ||
    (/^[0-9a-f]+$/i.test(pw) && (pw.length === 10 || pw.length === 26));
  return ok ? null : 'WEP keys are 5 or 13 characters (or 10 or 26 hex digits).';
}

/** Validates the generator form and returns the payload to encode, or per-field errors. */
export function buildQrPayload(input: QrInput): BuildResult {
  const errors: Record<string, string> = {};
  let payload = '';
  switch (input.type) {
    case 'text':
      if (!input.text.trim()) {
        errors.text = 'Enter some text.';
      }
      payload = input.text;
      break;
    case 'url': {
      const url = normalizeUrlInput(input.url);
      if (!input.url.trim()) {
        errors.url = 'Enter a web address.';
      } else if (!url) {
        errors.url = 'Enter a valid web address, like example.com.';
      }
      payload = url ?? '';
      break;
    }
    case 'wifi': {
      if (!input.ssid) {
        errors.ssid = 'Enter the network name.';
      } else if (utf8Length(input.ssid) > 32) {
        errors.ssid = 'Network names are at most 32 bytes.';
      }
      const pwProblem = wifiPasswordProblem(input.security, input.password);
      if (pwProblem) {
        errors.password = pwProblem;
      }
      payload =
        `WIFI:T:${input.security};S:${escapeMeField(input.ssid)};` +
        (input.security === 'nopass' ? '' : `P:${escapeMeField(input.password)};`) +
        (input.hidden ? 'H:true;' : '') +
        ';';
      break;
    }
    case 'contact': {
      const name = input.name.trim();
      const phone = cleanPhone(input.phone.trim());
      const email = input.email.trim();
      const org = input.org.trim();
      if (!name) {
        errors.name = 'Enter a name.';
      }
      if (phone && !PHONE_RE.test(phone)) {
        errors.phone = 'Enter a valid phone number.';
      }
      if (email && !EMAIL_RE.test(email)) {
        errors.email = 'Enter a valid email address.';
      }
      payload =
        input.format === 'mecard'
          ? buildMecard(name, phone, email, org)
          : buildVcard(name, phone, email, org);
      break;
    }
    case 'email': {
      const to = input.to.trim();
      if (!to) {
        errors.to = 'Enter an email address.';
      } else if (!EMAIL_RE.test(to)) {
        errors.to = 'Enter a valid email address.';
      }
      const q = [
        input.subject.trim() ? `subject=${encodeURIComponent(input.subject.trim())}` : '',
        input.body ? `body=${encodeURIComponent(input.body)}` : '',
      ].filter(Boolean);
      payload = `mailto:${to}${q.length ? `?${q.join('&')}` : ''}`;
      break;
    }
    case 'phone': {
      const n = cleanPhone(input.number.trim());
      if (!n) {
        errors.number = 'Enter a phone number.';
      } else if (!PHONE_RE.test(n)) {
        errors.number = 'Enter a valid phone number (digits, optional leading +).';
      }
      payload = `tel:${n}`;
      break;
    }
  }
  if (!Object.keys(errors).length && utf8Length(payload) > MAX_PAYLOAD_BYTES) {
    errors.form = 'That’s too much content for one QR code. Shorten it.';
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, payload };
}

function buildMecard(name: string, phone: string, email: string, org: string): string {
  return (
    `MECARD:N:${escapeMeField(name)};` +
    (phone ? `TEL:${escapeMeField(phone)};` : '') +
    (email ? `EMAIL:${escapeMeField(email)};` : '') +
    (org ? `ORG:${escapeMeField(org)};` : '') +
    ';'
  );
}

function buildVcard(name: string, phone: string, email: string, org: string): string {
  // N is structured (family;given;…): treat the last word as the family name.
  const words = name.split(/\s+/).filter(Boolean);
  const family = words.length > 1 ? words[words.length - 1] : name;
  const given = words.length > 1 ? words.slice(0, -1).join(' ') : '';
  return [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `N:${escapeVcard(family)};${escapeVcard(given)};;;`,
    `FN:${escapeVcard(name)}`,
    phone ? `TEL;TYPE=CELL:${escapeVcard(phone)}` : '',
    email ? `EMAIL;TYPE=INTERNET:${escapeVcard(email)}` : '',
    org ? `ORG:${escapeVcard(org)}` : '',
    'END:VCARD',
  ]
    .filter(Boolean)
    .join('\r\n');
}

/** Row-major '0'/'1' string of a module matrix (as `renderQrPng` expects). */
export function modulesToBits(size: number, data: ArrayLike<number>): string {
  let s = '';
  for (let i = 0; i < size * size; i++) {
    s += data[i] ? '1' : '0';
  }
  return s;
}

/**
 * SVG path of the dark modules (one subpath per horizontal run) for the on-screen preview:
 * a single element instead of one <Rect> per module.
 */
export function modulesToPath(size: number, data: ArrayLike<number>): string {
  let d = '';
  for (let y = 0; y < size; y++) {
    let x = 0;
    while (x < size) {
      if (!data[y * size + x]) {
        x++;
        continue;
      }
      const start = x;
      while (x < size && data[y * size + x]) {
        x++;
      }
      d += `M${start} ${y}h${x - start}v1h${start - x}z`;
    }
  }
  return d;
}

/** Pixels per module so the PNG is about `target` px wide (never above 2048 px). */
export function pngScale(size: number, margin: number, target = 1024): number {
  const modules = size + 2 * margin;
  const max = Math.floor(2048 / modules);
  return Math.max(1, Math.min(64, max, Math.round(target / modules)));
}

/** Safe file name for a generated code, e.g. "qr-wifi-home-network.png". */
export function qrFileName(type: QrInputType, hint: string): string {
  const slug = hint
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return `qr-${type}${slug ? `-${slug}` : ''}.png`;
}

// ---------------------------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------------------------

export type QrHistoryEntry = {
  id: string;
  raw: string;
  /** Epoch ms of the (latest) scan. */
  at: number;
  source: 'camera' | 'image';
};

export const QR_HISTORY_MAX = 50;
export const QR_HISTORY_KEY = 'qr-history';

/** Newest first; scanning the same code again moves it to the top instead of duplicating it. */
export function addHistoryEntry(
  list: QrHistoryEntry[],
  entry: QrHistoryEntry,
  max = QR_HISTORY_MAX,
): QrHistoryEntry[] {
  return [entry, ...list.filter(e => e.raw !== entry.raw)].slice(0, max);
}

/** Puts a deleted entry back in time order (Undo). */
export function restoreHistoryEntry(
  list: QrHistoryEntry[],
  entry: QrHistoryEntry,
  max = QR_HISTORY_MAX,
): QrHistoryEntry[] {
  return [...list.filter(e => e.raw !== entry.raw), entry]
    .sort((a, b) => b.at - a.at)
    .slice(0, max);
}

export function serializeHistory(list: QrHistoryEntry[]): string {
  return JSON.stringify({ v: 1, items: list });
}

/** Tolerates empty, corrupt or older data: returns only well-formed entries, newest first. */
export function parseStoredHistory(json: string): QrHistoryEntry[] {
  if (!json) {
    return [];
  }
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return [];
  }
  const items = (data as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) {
    return [];
  }
  const seen = new Set<string>();
  return items
    .filter(
      (e): e is QrHistoryEntry =>
        !!e &&
        typeof e.id === 'string' &&
        typeof e.raw === 'string' &&
        e.raw.length > 0 &&
        typeof e.at === 'number' &&
        Number.isFinite(e.at) &&
        (e.source === 'camera' || e.source === 'image'),
    )
    .sort((a, b) => b.at - a.at)
    .filter(e => (seen.has(e.raw) ? false : (seen.add(e.raw), true)))
    .slice(0, QR_HISTORY_MAX);
}

/** "Just now", "5 min ago", "Today, 14:05", "Yesterday, 09:30", or a date. */
export function formatScanTime(at: number, now: number): string {
  const diff = now - at;
  if (diff < 60_000) {
    return 'Just now';
  }
  if (diff < 3_600_000) {
    return `${Math.floor(diff / 60_000)} min ago`;
  }
  const d = new Date(at);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const t0 = startOfToday.getTime();
  if (at >= t0) {
    return `Today, ${hm}`;
  }
  if (at >= t0 - 86_400_000) {
    return `Yesterday, ${hm}`;
  }
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return `${d.getDate()} ${months[d.getMonth()]}${sameYear ? '' : ` ${d.getFullYear()}`}, ${hm}`;
}
