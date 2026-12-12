// Friendly messages for Firebase Authentication error codes. The English strings are
// translation keys in translations.json.

const FIREBASE_AUTH_MESSAGES: Record<string, string> = {
  "auth/invalid-phone-number": "Enter a valid Bangladeshi mobile number (01XXXXXXXXX).",
  "auth/missing-phone-number": "Enter a valid Bangladeshi mobile number (01XXXXXXXXX).",
  "auth/too-many-requests": "Too many attempts. Please wait a while and try again.",
  "auth/quota-exceeded": "The SMS limit has been reached. Please try again later.",
  "auth/invalid-verification-code": "The code is incorrect. Please check the SMS and try again.",
  "auth/missing-verification-code": "Enter the 6-digit code.",
  "auth/code-expired": "The code has expired. Please request a new one.",
  "auth/session-expired": "The code has expired. Please request a new one.",
  "auth/invalid-verification-id": "The code has expired. Please request a new one.",
  "auth/network-request-failed": "Network error. Check your internet connection and try again.",
  "auth/captcha-check-failed": "Security check failed. Please try again.",
  "auth/invalid-app-credential": "Security check failed. Please try again.",
  "auth/missing-app-credential": "Security check failed. Please try again.",
  "auth/user-disabled": "This account has been disabled.",
  "auth/operation-not-allowed": "Phone sign-in is not enabled for Biponi yet.",
  "auth/unauthorized-domain": "Sign-in is not allowed from this website address.",
  "auth/invalid-api-key": "Sign-in is not configured correctly.",
  "auth/api-key-not-valid": "Sign-in is not configured correctly.",
  "auth/app-not-authorized": "Sign-in is not configured correctly.",
  "auth/billing-not-enabled": "Sign-in is not configured correctly.",
};

export const GENERIC_SIGN_IN_ERROR = "Sign-in failed. Please try again.";

export function firebaseAuthErrorCode(error: unknown): string | null {
  if (typeof error === "object" && error !== null && "code" in error) {
    const { code } = error as { code: unknown };
    return typeof code === "string" ? code : null;
  }
  return null;
}

export function firebaseAuthErrorMessage(error: unknown): string {
  const code = firebaseAuthErrorCode(error);
  if (code && code in FIREBASE_AUTH_MESSAGES) return FIREBASE_AUTH_MESSAGES[code];
  // API-key errors arrive as auth/api-key-not-valid.-please-pass-a-valid-api-key.
  if (code?.startsWith("auth/api-key-not-valid")) return FIREBASE_AUTH_MESSAGES["auth/api-key-not-valid"];
  return GENERIC_SIGN_IN_ERROR;
}
