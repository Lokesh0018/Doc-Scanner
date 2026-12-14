import QRCode from 'qrcode';
import {
  addHistoryEntry,
  buildQrPayload,
  cleanPhone,
  displayHost,
  escapeMeField,
  escapeVcard,
  formatScanTime,
  modulesToBits,
  modulesToPath,
  normalizeUrlInput,
  openTarget,
  parseQrPayload,
  parseStoredHistory,
  pngScale,
  qrFileName,
  qrTitle,
  restoreHistoryEntry,
  QR_HISTORY_MAX,
  serializeHistory,
  shareableText,
  splitFields,
  type QrContent,
  type QrHistoryEntry,
} from '../src/domain/qr';

const kind = (raw: string) => parseQrPayload(raw).kind;
const asKind = <K extends QrContent['kind']>(raw: string, k: K) => {
  const c = parseQrPayload(raw);
  expect(c.kind).toBe(k);
  return c as Extract<QrContent, { kind: K }>;
};

describe('URL payloads', () => {
  it('recognises http(s) links and exposes the real host', () => {
    const c = asKind('https://www.Example.com/Path?q=1#x', 'url');
    expect(c.url).toBe('https://www.Example.com/Path?q=1#x');
    expect(c.host).toBe('www.example.com');
    expect(displayHost(c.host)).toBe('example.com');
    expect(c.warnings).toEqual([]);
    expect(qrTitle(c)).toBe('example.com');
  });

  it('normalises an upper-case scheme (alphanumeric-mode QR codes) so Android can open it', () => {
    const c = asKind('HTTPS://EXAMPLE.COM/ABC', 'url');
    expect(c.url).toBe('https://EXAMPLE.COM/ABC');
    expect(c.host).toBe('example.com');
  });

  it('treats bare www. hosts as https links', () => {
    expect(asKind('www.shmtech.in', 'url').url).toBe('https://www.shmtech.in');
  });

  it('flags user-info tricks, punycode, IP addresses and http', () => {
    const trick = asKind('https://google.com@evil.example/login', 'url');
    expect(trick.host).toBe('evil.example');
    expect(trick.warnings.join(' ')).toMatch(/really opens evil\.example/);
    expect(asKind('https://xn--pple-43d.com', 'url').warnings.join(' ')).toMatch(/international/);
    expect(asKind('https://аpple.com', 'url').warnings.join(' ')).toMatch(/international/);
    expect(asKind('https://192.168.1.1:8080/', 'url').warnings.join(' ')).toMatch(/IP address/);
    expect(asKind('http://example.com', 'url').warnings.join(' ')).toMatch(/isn’t encrypted/);
  });

  it('never classifies other schemes or malformed hosts as links', () => {
    // eslint-disable-next-line no-script-url -- asserting such payloads are never treated as links
    expect(kind('javascript:alert(1)')).toBe('text');
    expect(kind('intent://scan/#Intent;scheme=zxing;end')).toBe('text');
    expect(kind('ftp://example.com')).toBe('text');
    expect(kind('https://exa mple.com')).toBe('text');
    expect(kind('https://nodot')).toBe('text');
    expect(kind('https://example.com:99999')).toBe('text');
    expect(kind('https://999.1.1.1')).toBe('text');
    expect(kind('see https://example.com')).toBe('text');
  });

  it('opens only the normalised URL', () => {
    expect(openTarget(parseQrPayload('HTTP://A.B'))).toBe('http://A.B');
  });
});

describe('Wi-Fi payloads', () => {
  it('parses fields in any order with escapes', () => {
    const c = asKind('WIFI:S:My\\;Net\\:\\\\x;T:WPA;P:p\\"a\\,ss;H:true;;', 'wifi');
    expect(c).toEqual({
      kind: 'wifi',
      ssid: 'My;Net:\\x',
      security: 'WPA',
      password: 'p"a,ss',
      hidden: true,
    });
  });

  it('handles WEP, open networks and missing T', () => {
    expect(asKind('WIFI:T:WEP;S:old;P:abcde;;', 'wifi').security).toBe('WEP');
    const open = asKind('WIFI:T:nopass;S:Cafe;P:ignored;;', 'wifi');
    expect(open.security).toBe('nopass');
    expect(open.password).toBe('');
    expect(asKind('wifi:S:x;;', 'wifi').security).toBe('nopass');
    expect(asKind('WIFI:S:x;P:secret12;;', 'wifi').security).toBe('WPA');
    expect(asKind('WIFI:T:SAE;S:x;P:secret12;;', 'wifi').security).toBe('WPA');
  });

  it('strips unescaped surrounding quotes only', () => {
    expect(asKind('WIFI:S:"Quoted";T:nopass;;', 'wifi').ssid).toBe('Quoted');
    expect(asKind('WIFI:S:\\"Lit\\";T:nopass;;', 'wifi').ssid).toBe('"Lit"');
  });

  it('falls back to text without an SSID', () => {
    expect(kind('WIFI:T:WPA;P:x;;')).toBe('text');
  });

  it('round-trips through the builder', () => {
    const r = buildQrPayload({
      type: 'wifi',
      ssid: 'Home "5G"; a,b:c\\d',
      security: 'WPA',
      password: 'pa;ss:wo,rd"\\',
      hidden: true,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.payload).toBe(
      'WIFI:T:WPA;S:Home \\"5G\\"\\; a\\,b\\:c\\\\d;P:pa\\;ss\\:wo\\,rd\\"\\\\;H:true;;',
    );
    expect(parseQrPayload(r.payload)).toEqual({
      kind: 'wifi',
      ssid: 'Home "5G"; a,b:c\\d',
      security: 'WPA',
      password: 'pa;ss:wo,rd"\\',
      hidden: true,
    });
  });

  it('omits the password for open networks', () => {
    const r = buildQrPayload({
      type: 'wifi',
      ssid: 'Cafe',
      security: 'nopass',
      password: 'x',
      hidden: false,
    });
    expect(r).toEqual({ ok: true, payload: 'WIFI:T:nopass;S:Cafe;;' });
  });

  it('validates SSID and password rules', () => {
    const base = { type: 'wifi' as const, ssid: 'n', hidden: false };
    expect(buildQrPayload({ ...base, ssid: '', security: 'nopass', password: '' })).toMatchObject({
      ok: false,
      errors: { ssid: expect.any(String) },
    });
    expect(
      buildQrPayload({ ...base, ssid: 'é'.repeat(17), security: 'nopass', password: '' }),
    ).toMatchObject({ ok: false, errors: { ssid: expect.stringMatching(/32 bytes/) } });
    expect(buildQrPayload({ ...base, security: 'WPA', password: 'short' })).toMatchObject({
      ok: false,
      errors: { password: expect.stringMatching(/8–63/) },
    });
    expect(buildQrPayload({ ...base, security: 'WPA', password: 'g'.repeat(64) }).ok).toBe(false);
    expect(buildQrPayload({ ...base, security: 'WPA', password: 'ab'.repeat(32) }).ok).toBe(true);
    expect(buildQrPayload({ ...base, security: 'WPA', password: 'pässwörd1' }).ok).toBe(false);
    expect(buildQrPayload({ ...base, security: 'WEP', password: 'abcde' }).ok).toBe(true);
    expect(buildQrPayload({ ...base, security: 'WEP', password: '0123456789' }).ok).toBe(true);
    expect(buildQrPayload({ ...base, security: 'WEP', password: 'abcdef' }).ok).toBe(false);
  });
});

describe('contacts', () => {
  it('parses MECARD with Last,First names and multiple numbers', () => {
    const c = asKind(
      'MECARD:N:Doe,John;TEL:+15551234;TEL:555-9876;EMAIL:j@d.com;ORG:Acme\\, Inc.;URL:https\\://x.com;ADR:1 Main St,Town;;',
      'contact',
    );
    expect(c).toMatchObject({
      format: 'mecard',
      name: 'John Doe',
      phones: ['+15551234', '555-9876'],
      emails: ['j@d.com'],
      org: 'Acme, Inc.',
      urls: ['https://x.com'],
      address: '1 Main St, Town',
    });
    expect(qrTitle(c)).toBe('John Doe');
  });

  it('parses vCard 3.0 with folding, params, groups and escapes', () => {
    const c = asKind(
      [
        'BEGIN:VCARD',
        'VERSION:3.0',
        'N:Doe;Jane;Q;Dr.;',
        'FN:Dr. Jane Q',
        '  Doe',
        'TEL;TYPE=CELL,VOICE:+44 20 1234',
        'item1.EMAIL;TYPE=INTERNET:jane@example.org',
        'ORG:Acme\\, Ltd;R&D',
        'ADR;TYPE=WORK:;;1 High St;London;;N1;UK',
        'NOTE:Line 1\\nLine 2',
        'END:VCARD',
      ].join('\r\n'),
      'contact',
    );
    expect(c).toMatchObject({
      format: 'vcard',
      name: 'Dr. Jane Q Doe',
      phones: ['+44 20 1234'],
      emails: ['jane@example.org'],
      org: 'Acme, Ltd, R&D',
      address: '1 High St, London, N1, UK',
      note: 'Line 1\nLine 2',
    });
  });

  it('builds a name from N when FN is missing and accepts vCard 4 tel: URIs', () => {
    const c = asKind(
      'BEGIN:VCARD\nVERSION:4.0\nN:Smith;Ann;;;\nTEL:tel:+123456\nEND:VCARD',
      'contact',
    );
    expect(c.name).toBe('Ann Smith');
    expect(c.phones).toEqual(['+123456']);
  });

  it('builds MECARD and vCard 3.0 payloads that parse back', () => {
    const input = {
      type: 'contact' as const,
      name: "Jo; O'Neil, Jr",
      phone: '+1 (555) 123-4567',
      email: 'jo@example.com',
      org: 'A:B "C"',
    };
    const me = buildQrPayload({ ...input, format: 'mecard' });
    expect(me).toEqual({
      ok: true,
      payload:
        'MECARD:N:Jo\\; O\'Neil\\, Jr;TEL:+15551234567;EMAIL:jo@example.com;ORG:A\\:B \\"C\\";;',
    });
    if (me.ok) {
      expect(parseQrPayload(me.payload)).toMatchObject({
        name: "Jo; O'Neil, Jr",
        phones: ['+15551234567'],
        org: 'A:B "C"',
      });
    }
    const vc = buildQrPayload({ ...input, format: 'vcard' });
    expect(vc.ok).toBe(true);
    if (vc.ok) {
      expect(vc.payload.split('\r\n')).toEqual([
        'BEGIN:VCARD',
        'VERSION:3.0',
        "N:Jr;Jo\\; O'Neil\\,;;;",
        "FN:Jo\\; O'Neil\\, Jr",
        'TEL;TYPE=CELL:+15551234567',
        'EMAIL;TYPE=INTERNET:jo@example.com',
        'ORG:A:B "C"',
        'END:VCARD',
      ]);
      expect(parseQrPayload(vc.payload)).toMatchObject({
        name: "Jo; O'Neil, Jr",
        emails: ['jo@example.com'],
        org: 'A:B "C"',
      });
    }
  });

  it('validates contact fields', () => {
    const r = buildQrPayload({
      type: 'contact',
      format: 'vcard',
      name: ' ',
      phone: '12',
      email: 'nope',
      org: '',
    });
    expect(r).toEqual({
      ok: false,
      errors: { name: expect.any(String), phone: expect.any(String), email: expect.any(String) },
    });
  });
});

describe('email, phone, sms and geo', () => {
  it('parses mailto with percent-encoding and keeps +', () => {
    expect(parseQrPayload('mailto:a+b@x.com?subject=Hi%20there&body=L1%0AL2')).toEqual({
      kind: 'email',
      to: 'a+b@x.com',
      subject: 'Hi there',
      body: 'L1\nL2',
    });
    expect(asKind('MAILTO:?to=z@x.com&subject=%E0%A4', 'email')).toMatchObject({
      to: 'z@x.com',
      subject: '%E0%A4', // malformed escapes never throw
    });
  });

  it('parses MATMSG', () => {
    expect(parseQrPayload('MATMSG:TO:a@b.co;SUB:Re\\: hi;BODY:x;;')).toEqual({
      kind: 'email',
      to: 'a@b.co',
      subject: 'Re: hi',
      body: 'x',
    });
  });

  it('parses tel and rejects digit-less numbers', () => {
    expect(parseQrPayload('tel:+1-555-0100')).toEqual({ kind: 'phone', number: '+1-555-0100' });
    expect(kind('tel:abc')).toBe('text');
    expect(openTarget(parseQrPayload('TEL:+1 (555) 0100'))).toBe('tel:+15550100');
  });

  it('parses sms:, SMSTO: and MMSTO: forms', () => {
    expect(parseQrPayload('sms:+15550100?body=Hello%20you')).toEqual({
      kind: 'sms',
      number: '+15550100',
      body: 'Hello you',
    });
    expect(parseQrPayload('SMSTO:+15550100:Hi: there')).toEqual({
      kind: 'sms',
      number: '+15550100',
      body: 'Hi: there',
    });
    expect(asKind('sms:12345;?body=x', 'sms')).toMatchObject({ number: '12345', body: 'x' });
    expect(openTarget(parseQrPayload('smsto:555 0100:a b'))).toBe('sms:5550100?body=a%20b');
  });

  it('parses geo with altitude, params and labels', () => {
    expect(parseQrPayload('geo:48.8584,2.2945')).toEqual({
      kind: 'geo',
      lat: 48.8584,
      lng: 2.2945,
      label: '',
    });
    expect(asKind('GEO:-33.9,151.2,10;u=35?q=-33.9,151.2(Opera House)', 'geo').label).toBe(
      'Opera House',
    );
    expect(asKind('geo:1,2?q=Cafe%20Rio', 'geo').label).toBe('Cafe Rio');
    expect(kind('geo:91,0')).toBe('text');
    expect(kind('geo:0,181')).toBe('text');
    expect(openTarget(parseQrPayload('geo:1.5,2?q=Home'))).toBe('geo:1.5,2?q=1.5,2(Home)');
  });

  it('builds email and phone payloads', () => {
    expect(
      buildQrPayload({ type: 'email', to: ' a@b.co ', subject: 'Hi & bye', body: 'x=1\ny' }),
    ).toEqual({ ok: true, payload: 'mailto:a@b.co?subject=Hi%20%26%20bye&body=x%3D1%0Ay' });
    expect(buildQrPayload({ type: 'email', to: 'a@b.co', subject: '', body: '' })).toEqual({
      ok: true,
      payload: 'mailto:a@b.co',
    });
    expect(buildQrPayload({ type: 'email', to: 'a@b.co?cc=x@y.z', subject: '', body: '' }).ok).toBe(
      false,
    );
    expect(buildQrPayload({ type: 'phone', number: '+44 (20) 7946-0018' })).toEqual({
      ok: true,
      payload: 'tel:+442079460018',
    });
    expect(buildQrPayload({ type: 'phone', number: '12ab' }).ok).toBe(false);
    expect(cleanPhone('+1 (555) 01.00')).toBe('+15550100');
  });
});

describe('text and URL building', () => {
  it('requires non-blank text and keeps it verbatim', () => {
    expect(buildQrPayload({ type: 'text', text: '  ' }).ok).toBe(false);
    expect(buildQrPayload({ type: 'text', text: ' a\nb ' })).toEqual({
      ok: true,
      payload: ' a\nb ',
    });
    expect(parseQrPayload(' plain words ')).toEqual({ kind: 'text', text: ' plain words ' });
  });

  it('normalises URLs and rejects non-web addresses', () => {
    expect(normalizeUrlInput('example.com/a')).toBe('https://example.com/a');
    expect(normalizeUrlInput('HTTP://Example.com')).toBe('http://Example.com');
    expect(normalizeUrlInput('mailto:x@y.z')).toBeNull();
    expect(normalizeUrlInput('not a url')).toBeNull();
    expect(buildQrPayload({ type: 'url', url: 'shmtech.in' })).toEqual({
      ok: true,
      payload: 'https://shmtech.in',
    });
    expect(buildQrPayload({ type: 'url', url: '' })).toMatchObject({ ok: false });
  });

  it('rejects payloads that cannot fit in a QR code', () => {
    expect(buildQrPayload({ type: 'text', text: 'x'.repeat(3000) })).toMatchObject({
      ok: false,
      errors: { form: expect.any(String) },
    });
  });

  it('builder output is encodable by the qrcode package', () => {
    const r = buildQrPayload({ type: 'text', text: 'x'.repeat(2331) });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(() => QRCode.create(r.payload, { errorCorrectionLevel: 'M' })).not.toThrow();
    }
  });
});

describe('escaping helpers', () => {
  it('escapes the MECARD/Wi-Fi special characters', () => {
    expect(escapeMeField('a\\b;c,d:e"f')).toBe('a\\\\b\\;c\\,d\\:e\\"f');
  });

  it('escapes vCard text values', () => {
    expect(escapeVcard('a\\b,c;d\r\ne\nf')).toBe('a\\\\b\\,c\\;d\\ne\\nf');
  });

  it('splitFields keeps escaped separators and splits unescaped commas into parts', () => {
    expect(splitFields('N:a\\,b,c;X;;')).toEqual([
      { key: 'N', value: 'a,b,c', parts: ['a,b', 'c'] },
    ]);
  });
});

describe('presentation', () => {
  it('builds share text per type', () => {
    expect(shareableText(parseQrPayload('WIFI:T:WPA;S:Net;P:pw123456;;'), '')).toBe(
      'Wi-Fi: Net\nSecurity: WPA/WPA2/WPA3\nPassword: pw123456',
    );
    expect(shareableText(parseQrPayload('hello'), 'hello')).toBe('hello');
  });

  it('truncates long text titles to the first line', () => {
    expect(qrTitle(parseQrPayload(`${'a'.repeat(100)}\nsecond`))).toHaveLength(80);
    expect(qrTitle(parseQrPayload('line1\nline2'))).toBe('line1');
  });

  it('has no open target for Wi-Fi, contacts or text', () => {
    expect(openTarget(parseQrPayload('WIFI:S:x;;'))).toBeNull();
    expect(openTarget(parseQrPayload('MECARD:N:x;;'))).toBeNull();
    expect(openTarget(parseQrPayload('hi'))).toBeNull();
  });
});

describe('PNG helpers', () => {
  it('serialises a module matrix row-major', () => {
    expect(modulesToBits(2, [1, 0, 0, 1])).toBe('1001');
    const m = QRCode.create('hi', { errorCorrectionLevel: 'M' }).modules;
    const bits = modulesToBits(m.size, m.data);
    expect(bits).toHaveLength(m.size * m.size);
    expect(bits[0]).toBe(m.get(0, 0) ? '1' : '0');
    expect(bits[m.size + 3]).toBe(m.get(1, 3) ? '1' : '0');
  });

  it('draws dark runs as one path', () => {
    expect(modulesToPath(3, [1, 1, 0, 0, 0, 0, 1, 0, 1])).toBe(
      'M0 0h2v1h-2zM0 2h1v1h-1zM2 2h1v1h-1z',
    );
    expect(modulesToPath(2, [0, 0, 0, 0])).toBe('');
  });

  it('chooses a scale near 1024 px and never above 2048 px', () => {
    expect(pngScale(21, 4)).toBe(35); // 29 modules → 1015 px
    expect(pngScale(177, 4)).toBe(6); // 185 modules → 1110 px
    expect((177 + 8) * pngScale(177, 4, 4000)).toBeLessThanOrEqual(2048);
  });

  it('makes safe file names', () => {
    expect(qrFileName('url', 'https://Shm Tech.in/a?b')).toBe('qr-url-shm-tech-in-a-b.png');
    expect(qrFileName('text', '!!!')).toBe('qr-text.png');
    expect(qrFileName('wifi', 'x'.repeat(60))).toBe(`qr-wifi-${'x'.repeat(40)}.png`);
  });
});

describe('history', () => {
  const e = (id: string, raw: string, at: number): QrHistoryEntry => ({
    id,
    raw,
    at,
    source: 'camera',
  });

  it('adds newest first, de-duplicates by content and caps the list', () => {
    let list: QrHistoryEntry[] = [];
    for (let i = 0; i < 60; i++) {
      list = addHistoryEntry(list, e(`id${i}`, `code${i}`, i));
    }
    expect(list).toHaveLength(QR_HISTORY_MAX);
    expect(list[0].id).toBe('id59');
    list = addHistoryEntry(list, e('again', 'code30', 100));
    expect(list).toHaveLength(QR_HISTORY_MAX);
    expect(list[0]).toMatchObject({ id: 'again', raw: 'code30' });
    expect(list.filter(x => x.raw === 'code30')).toHaveLength(1);
  });

  it('restores a deleted entry in time order', () => {
    const list = [e('c', 'z', 30), e('a', 'x', 10)];
    expect(restoreHistoryEntry(list, e('b', 'y', 20)).map(x => x.id)).toEqual(['c', 'b', 'a']);
  });

  it('round-trips and survives corrupt storage', () => {
    const list = [e('a', 'x', 2), e('b', 'y', 1)];
    expect(parseStoredHistory(serializeHistory(list))).toEqual(list);
    expect(parseStoredHistory('')).toEqual([]);
    expect(parseStoredHistory('{oops')).toEqual([]);
    expect(parseStoredHistory('{"items":3}')).toEqual([]);
    expect(
      parseStoredHistory(
        JSON.stringify({
          v: 1,
          items: [
            e('old', 'dup', 1),
            { id: 'bad', raw: '', at: 1, source: 'camera' },
            { id: 'bad2', raw: 'z', at: 'x', source: 'camera' },
            { id: 'bad3', raw: 'z', at: 1, source: 'web' },
            e('new', 'dup', 5),
            null,
          ],
        }),
      ),
    ).toEqual([e('new', 'dup', 5)]);
  });

  it('formats scan times relative to now', () => {
    const now = new Date(2026, 5, 15, 14, 30).getTime();
    expect(formatScanTime(now - 10_000, now)).toBe('Just now');
    expect(formatScanTime(now - 5 * 60_000, now)).toBe('5 min ago');
    expect(formatScanTime(new Date(2026, 5, 15, 9, 5).getTime(), now)).toBe('Today, 09:05');
    expect(formatScanTime(new Date(2026, 5, 14, 23, 59).getTime(), now)).toBe('Yesterday, 23:59');
    expect(formatScanTime(new Date(2026, 0, 2, 8, 0).getTime(), now)).toBe('2 Jan, 08:00');
    expect(formatScanTime(new Date(2025, 11, 31, 8, 0).getTime(), now)).toBe('31 Dec 2025, 08:00');
  });
});
