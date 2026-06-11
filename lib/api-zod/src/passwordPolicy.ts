/**
 * Shared password strength policy.
 *
 * Single source of truth enforced on both the client (Add User / Reset Password
 * dialogs) and the server (POST/PATCH /users). Keep this in sync nowhere else —
 * import from here.
 */

export const PASSWORD_MIN_LENGTH = 8;

export const PASSWORD_POLICY_DESCRIPTION =
  "Must be at least 8 characters and include an uppercase letter, a lowercase letter, and a number.";

/**
 * Validate a password against the strength policy.
 *
 * @returns a clear, friendly error message when the password is too weak, or
 *   `null` when it satisfies the policy.
 */
export function validatePassword(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`;
  }
  if (!/[a-z]/.test(password)) {
    return "Password must include a lowercase letter.";
  }
  if (!/[A-Z]/.test(password)) {
    return "Password must include an uppercase letter.";
  }
  if (!/[0-9]/.test(password)) {
    return "Password must include a number.";
  }
  return null;
}
