export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72;
export const PASSWORD_HINT =
  'Use 8–72 characters with uppercase, lowercase and a number.';

export interface PasswordRule {
  key: string;
  label: string;
  test: (value: string) => boolean;
}

export const PASSWORD_RULES: PasswordRule[] = [
  {
    key: 'length',
    label: `8 to ${PASSWORD_MAX_LENGTH} characters`,
    test: (v) => v.length >= PASSWORD_MIN_LENGTH && v.length <= PASSWORD_MAX_LENGTH,
  },
  {
    key: 'lower',
    label: 'One lowercase letter (a-z)',
    test: (v) => /[a-z]/.test(v),
  },
  {
    key: 'upper',
    label: 'One uppercase letter (A-Z)',
    test: (v) => /[A-Z]/.test(v),
  },
  {
    key: 'number',
    label: 'One number (0-9)',
    test: (v) => /[0-9]/.test(v),
  },
];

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
