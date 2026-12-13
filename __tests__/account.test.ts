import {
  authErrorText,
  cleanResetCode,
  looksLikeEmail,
  normalizeEmail,
  passwordProblem,
} from '../src/domain/account';

describe('passwordProblem (same rule as the server)', () => {
  it('accepts 8–128 characters with letters and a number', () => {
    expect(passwordProblem('abcdefg1')).toBeNull();
    expect(passwordProblem(`a1${'x'.repeat(126)}`)).toBeNull();
  });
  it('rejects short, long, letter-less and number-less passwords', () => {
    expect(passwordProblem('abc1')).toMatch(/at least 8/);
    expect(passwordProblem(`a1${'x'.repeat(127)}`)).toMatch(/at most 128/);
    expect(passwordProblem('12345678')).toMatch(/letter/);
    expect(passwordProblem('abcdefgh')).toMatch(/number/);
  });
});

describe('email helpers', () => {
  it('normalises like the server (trim + lower-case)', () => {
    expect(normalizeEmail('  Ana@Example.COM ')).toBe('ana@example.com');
  });
  it('does a light shape check', () => {
    expect(looksLikeEmail('ana@example.com')).toBe(true);
    expect(looksLikeEmail(' ana@example.com ')).toBe(true);
    expect(looksLikeEmail('ana@example')).toBe(false);
    expect(looksLikeEmail('ana example.com')).toBe(false);
    expect(looksLikeEmail('')).toBe(false);
  });
});

describe('cleanResetCode', () => {
  it('keeps at most 6 digits', () => {
    expect(cleanResetCode('12 34-56')).toBe('123456');
    expect(cleanResetCode('1234567')).toBe('123456');
    expect(cleanResetCode('ab')).toBe('');
  });
});

describe('authErrorText', () => {
  it('maps every account error code to friendly text', () => {
    const codes = [
      'INVALID_CREDENTIALS',
      'ACCOUNT_PENDING',
      'ACCOUNT_REJECTED',
      'ACCOUNT_DISABLED',
      'ACCOUNT_LOCKED',
      'RATE_LIMITED',
      'INVALID_CODE',
      'RESET_UNAVAILABLE',
      'MAIL_FAILED',
      'OFFLINE',
    ];
    const texts = codes.map(c => authErrorText(c, 'server text'));
    for (const t of texts) {
      expect(t).not.toBe('server text');
      expect(t.length).toBeGreaterThan(10);
    }
    expect(new Set(texts).size).toBe(codes.length);
    expect(authErrorText('ACCOUNT_PENDING')).toMatch(/approve/);
    expect(authErrorText('RESET_UNAVAILABLE')).toMatch(/administrator/);
  });
  it('falls back to the server message for unknown codes', () => {
    expect(authErrorText('VALIDATION_FAILED', 'Enter your name')).toBe('Enter your name');
    expect(authErrorText('WHATEVER')).toMatch(/Try again/);
  });
});
