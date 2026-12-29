import { authenticator } from 'otplib';

// The backend generates TOTP secrets with otplib defaults (SHA-1, 6 digits,
// 30s step), so generating from the same library guarantees matching codes.
// otplib accepts only the current step (no window), so a code generated in the
// last seconds of a step can expire in flight. Wait for a fresh step first.
// Anti-replay only kicks in on the login verify path, and each E2E test runs
// as its own isolated user, so a freshly generated code is always accepted.
export async function generateTotp(secret: string): Promise<string> {
  const msLeft = 30_000 - (Date.now() % 30_000);
  if (msLeft < 3_000) {
    await new Promise((resolve) => setTimeout(resolve, msLeft));
  }
  return authenticator.generate(secret);
}
