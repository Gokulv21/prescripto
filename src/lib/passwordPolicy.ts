export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72;
export const PASSWORD_HINT =
  'Use at least 8 characters with uppercase, lowercase and a number.';

/**
 * Returns an error message when the password is weak, or null when it is valid.
 * Keep this in sync with the server-side checks in the edge functions.
 */
export function getPasswordPolicyError(password: string): string | null {
  const value = String(password || '');
  if (value.length < PASSWORD_MIN_LENGTH) {
    return `Password must be at least ${PASSWORD_MIN_LENGTH} characters long.`;
  }
  if (value.length > PASSWORD_MAX_LENGTH) {
    return `Password cannot exceed ${PASSWORD_MAX_LENGTH} characters.`;
  }
  if (!/[a-z]/.test(value) || !/[A-Z]/.test(value) || !/[0-9]/.test(value)) {
    return PASSWORD_HINT;
  }
  return null;
}
