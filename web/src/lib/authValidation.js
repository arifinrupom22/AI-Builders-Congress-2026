/**
 * Sign-in and sign-up input rules.
 *
 * Kept out of the form component so the messages can be tested without a
 * browser. Each helper returns a translation key (or null), never a sentence,
 * so the same rule speaks both interface languages.
 */

/** The account password minimum. Matches the server's PASSWORD_MIN. */
export const MIN_PASSWORD = 10;
export const MAX_DISPLAY_NAME = 60;

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(raw) {
  const value = String(raw ?? '').trim();
  return value.length > 0 && value.length <= 254 && EMAIL_RE.test(value);
}

export function emailProblem(raw) {
  const value = String(raw ?? '').trim();
  if (value.length === 0) return 'auth.emailRequired';
  if (!isValidEmail(value)) return 'auth.emailInvalid';
  return null;
}

export function passwordProblem(password) {
  const value = String(password ?? '');
  if (value.length === 0) return 'auth.passwordRequired';
  if (value.length < MIN_PASSWORD) return 'auth.passwordShort';
  return null;
}

export function confirmProblem(password, confirm) {
  const value = String(confirm ?? '');
  if (value.length === 0) return 'auth.passwordConfirmRequired';
  if (value !== password) return 'auth.passwordMismatch';
  return null;
}

export function displayNameProblem(raw) {
  const value = String(raw ?? '').trim();
  if (value.length === 0) return 'auth.nameRequired';
  if (value.length > MAX_DISPLAY_NAME) return 'auth.nameLong';
  return null;
}

/**
 * The message the login page shows after Firebase sends the person back from
 * the verification link. `null` means "no notice".
 */
export function verificationNotice(params) {
  if (!params || typeof params.get !== 'function') return null;
  return params.get('verified') === '1' ? 'verified' : null;
}

export default {
  MIN_PASSWORD,
  EMAIL_RE,
  isValidEmail,
  emailProblem,
  passwordProblem,
  confirmProblem,
  displayNameProblem,
  verificationNotice,
};
