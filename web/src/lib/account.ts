/** Pure account helpers (unit-tested in test/account.test.ts). */

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

/** Mirrors the server's password rule. Returns a user-facing problem, or null when the password is acceptable. */
export function passwordProblem(pw: string): string | null {
  if (pw.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (pw.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters.`;
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'Use letters and at least one number.';
  return null;
}

export const PASSWORD_HINT = `${PASSWORD_MIN}+ characters, with letters and at least one number.`;

/** Loose email shape check; the server is the authority. */
export const looksLikeEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());

/** Reset codes are exactly 6 digits; strips anything else the user pasted. */
export const cleanCode = (s: string) => s.replace(/\D/g, '').slice(0, 6);

const GB = 1024 ** 3;
/** Storage limits an administrator can choose (binary GB, as the server counts them). */
export const QUOTA_CHOICES = [1, 2, 5, 10, 25].map(n => ({ bytes: n * GB, label: `${n} GB` }));
export const DEFAULT_QUOTA = 2 * GB;

/** Label for a quota: exact "N GB" for whole gigabytes, otherwise rounded to 0.1 GB / MB. */
export function quotaLabel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes % GB === 0) return `${bytes / GB} GB`;
  if (bytes >= GB) return `${(bytes / GB).toFixed(1)} GB`;
  return `${Math.round(bytes / 1024 ** 2)} MB`;
}

/** Fraction of quota used, clamped to 0..1. */
export const usageFraction = (used: number, quota: number) => (quota > 0 ? Math.max(0, Math.min(1, used / quota)) : 0);

/** Error codes that mean this browser's session is gone and the user must sign in again. */
export const SESSION_LOST_CODES = ['DEVICE_REVOKED', 'ACCOUNT_DISABLED', 'UNAUTHENTICATED'] as const;

/** Short explanation shown on the sign-in screen after the session was lost. */
export function sessionLostText(code: string): string | null {
  switch (code) {
    case 'DEVICE_REVOKED':
      return 'This browser was signed out. Sign in again to continue.';
    case 'ACCOUNT_DISABLED':
      return 'Your account has been disabled. Contact your administrator.';
    case 'UNAUTHENTICATED':
      return 'Your session ended. Sign in again to continue.';
    default:
      return null;
  }
}

/** Friendly names for browser + OS, used as the device name for this browser's session. */
export function browserName(ua: string): string {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  return `${browser}${os ? ` on ${os}` : ''}`;
}

/** Initials for an avatar: "Jane Doe" → "JD", "jane@x.com" → "J". */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = parts[0]!.charAt(0);
  const last = parts.length > 1 ? parts[parts.length - 1]!.charAt(0) : '';
  return (first + last).toUpperCase();
}

/** DOM event fired after an admin changes accounts, so the sidebar's pending badge refreshes. */
export const USERS_CHANGED_EVENT = 'shm:users-changed';
export const notifyUsersChanged = () => window.dispatchEvent(new Event(USERS_CHANGED_EVENT));
