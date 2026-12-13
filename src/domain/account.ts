/** Account rules shared by the sign-in screens (API_DOCUMENTATION.md → Accounts). Pure. */

export type AccountUser = { name: string; email: string; role: 'user' | 'admin' };

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

/** Same rule as the server: 8–128 characters, letters and at least one number. */
export function passwordProblem(password: string): string | null {
  if (password.length < PASSWORD_MIN) {
    return `Use at least ${PASSWORD_MIN} characters.`;
  }
  if (password.length > PASSWORD_MAX) {
    return `Use at most ${PASSWORD_MAX} characters.`;
  }
  if (!/[A-Za-z]/.test(password)) {
    return 'Include at least one letter.';
  }
  if (!/[0-9]/.test(password)) {
    return 'Include at least one number.';
  }
  return null;
}

/** Light client-side check only; the server is the authority. */
export const looksLikeEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

/** 6-digit reset code: keeps digits only. */
export const cleanResetCode = (input: string) => input.replace(/\D/g, '').slice(0, 6);

/** Friendly, user-safe text for an API error code (falls back to the server's own message). */
export function authErrorText(code: string, fallback?: string): string {
  switch (code) {
    case 'INVALID_CREDENTIALS':
      return 'That email and password don’t match. Check them and try again.';
    case 'ACCOUNT_PENDING':
      return 'Your account is waiting for an administrator to approve it. Try again once you’ve been approved.';
    case 'ACCOUNT_REJECTED':
      return 'Your account request wasn’t approved. Contact your administrator.';
    case 'ACCOUNT_DISABLED':
      return 'This account has been turned off. Contact your administrator.';
    case 'ACCOUNT_LOCKED':
      return 'Too many wrong passwords. Wait 15 minutes, then try again.';
    case 'RATE_LIMITED':
      return 'Too many attempts. Wait a few minutes and try again.';
    case 'INVALID_CODE':
      return 'That code is wrong or has expired. Check your email or request a new code.';
    case 'RESET_UNAVAILABLE':
      return 'Password reset by email isn’t available on this server. Ask your administrator to reset your password.';
    case 'MAIL_FAILED':
      return 'The email couldn’t be sent. Try again later, or ask your administrator.';
    case 'OFFLINE':
      return 'Can’t reach the server. Check the address and your internet connection.';
    case 'ALREADY_BOOTSTRAPPED':
      return 'This server already has an administrator. Sign in instead.';
    case 'PAIRING_EXPIRED':
      return 'That code has expired or was already used. Create a new one on your other device.';
    case 'UNAUTHENTICATED':
      return fallback || 'That code isn’t valid.';
    default:
      return fallback || 'Something went wrong. Try again.';
  }
}
