import { describe, expect, it } from 'vitest';
import {
  DEFAULT_QUOTA,
  QUOTA_CHOICES,
  browserName,
  cleanCode,
  initials,
  looksLikeEmail,
  passwordProblem,
  quotaLabel,
  sessionLostText,
  usageFraction,
} from '../src/lib/account';

describe('password rule (mirrors the server)', () => {
  it('accepts 8–128 characters with letters and a number', () => {
    expect(passwordProblem('abcdefg1')).toBeNull();
    expect(passwordProblem('Correct horse 9')).toBeNull();
    expect(passwordProblem('a1'.repeat(64))).toBeNull(); // exactly 128
  });
  it('rejects short, long, letter-only and digit-only passwords', () => {
    expect(passwordProblem('abc1')).toMatch(/at least 8/);
    expect(passwordProblem('a1'.repeat(64) + 'x')).toMatch(/at most 128/);
    expect(passwordProblem('abcdefgh')).toMatch(/number/);
    expect(passwordProblem('12345678')).toMatch(/letters/);
    expect(passwordProblem('')).not.toBeNull();
  });
});

describe('form helpers', () => {
  it('checks email shape loosely', () => {
    expect(looksLikeEmail(' jane@example.com ')).toBe(true);
    expect(looksLikeEmail('jane@example')).toBe(false);
    expect(looksLikeEmail('jane example.com')).toBe(false);
  });
  it('keeps only 6 digits of a reset code', () => {
    expect(cleanCode('12 34-56')).toBe('123456');
    expect(cleanCode('1234567')).toBe('123456');
    expect(cleanCode('ab')).toBe('');
  });
  it('builds initials', () => {
    expect(initials('Jane Mary Doe')).toBe('JD');
    expect(initials('  jane ')).toBe('J');
    expect(initials('')).toBe('?');
  });
  it('names the browser for the device list', () => {
    expect(browserName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36 Edg/140.0')).toBe('Edge on Windows');
    expect(browserName('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15')).toBe('Safari on Mac');
    expect(browserName('Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36')).toBe('Chrome on Android');
    expect(browserName('curl/8')).toBe('Browser');
  });
});

describe('storage quotas', () => {
  it('offers 1, 2, 5, 10 and 25 GB in binary bytes, defaulting to 2 GB', () => {
    expect(QUOTA_CHOICES.map(c => c.label)).toEqual(['1 GB', '2 GB', '5 GB', '10 GB', '25 GB']);
    expect(QUOTA_CHOICES[0]!.bytes).toBe(1073741824);
    expect(DEFAULT_QUOTA).toBe(2 * 1024 ** 3);
    expect(QUOTA_CHOICES.some(c => c.bytes === DEFAULT_QUOTA)).toBe(true);
    // Server accepts 50 MB – 1 TB.
    expect(QUOTA_CHOICES.every(c => c.bytes >= 50 * 1024 ** 2 && c.bytes <= 1024 ** 4)).toBe(true);
  });
  it('labels quotas', () => {
    expect(quotaLabel(10 * 1024 ** 3)).toBe('10 GB');
    expect(quotaLabel(1.5 * 1024 ** 3)).toBe('1.5 GB');
    expect(quotaLabel(500 * 1024 ** 2)).toBe('500 MB');
    expect(quotaLabel(0)).toBe('—');
  });
  it('clamps usage fractions', () => {
    expect(usageFraction(1, 4)).toBe(0.25);
    expect(usageFraction(10, 4)).toBe(1);
    expect(usageFraction(1, 0)).toBe(0);
  });
});

describe('session lost messages', () => {
  it('explains each sign-out reason', () => {
    expect(sessionLostText('DEVICE_REVOKED')).toMatch(/signed out/);
    expect(sessionLostText('ACCOUNT_DISABLED')).toMatch(/disabled/);
    expect(sessionLostText('UNAUTHENTICATED')).toMatch(/session ended/);
    expect(sessionLostText('NOT_FOUND')).toBeNull();
  });
});
