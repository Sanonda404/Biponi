import { useState, type FormEvent } from "react";
import { ArrowLeft, KeyRound, Loader2, Phone, ShieldCheck, UserPlus } from "lucide-react";
import { authApi } from "../api/auth_api";
import { getApiErrorMessage } from "../api/api";
import type {
  Language,
  OtpChallengeResponse,
  UserCreate,
  UserProfile,
  UserRole,
} from "../types/types";

const BD_PHONE_REGEX = /^\+8801[3-9]\d{8}$/;

interface AuthPageProps {
  onSuccess?: (token: string, user?: UserProfile) => void;
}

export function AuthPage({ onSuccess }: AuthPageProps) {
  const [activeTab, setActiveTab] = useState<"login" | "signup">("login");
  const [otpChallenge, setOtpChallenge] = useState<OtpChallengeResponse | null>(
    null,
  );

  // Login state
  const [loginPhone, setLoginPhone] = useState("+8801");

  // Signup state matching UserCreate
  const [role, setRole] = useState<UserRole>("farmer");
  const [signupPhone, setSignupPhone] = useState("+8801");
  const [fullName, setFullName] = useState("");
  const [preferredLanguage, setPreferredLanguage] = useState<Language>("bn");
  const [hasSmartphone, setHasSmartphone] = useState<boolean>(false);
  const [unionIdInput, setUnionIdInput] = useState("");

  // OTP state
  const [otpCode, setOtpCode] = useState("");

  // Request feedback state
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  function validatePhone(rawPhone: string): string | null {
    const trimmed = rawPhone.trim();
    if (!BD_PHONE_REGEX.test(trimmed)) {
      return "Phone must be in format +8801XXXXXXXXX (e.g. +8801712345678).";
    }
    return null;
  }

  function switchTab(tab: "login" | "signup") {
    setActiveTab(tab);
    setOtpChallenge(null);
    setOtpCode("");
    setError("");
    setInfo("");
  }

  async function handleLoginSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setInfo("");

    const phoneError = validatePhone(loginPhone);
    if (phoneError) {
      setError(phoneError);
      return;
    }

    setSubmitting(true);
    try {
      const challenge = await authApi.requestLoginOtp({
        phone: loginPhone.trim(),
      });
      setOtpChallenge(challenge);
      setOtpCode("");
      setInfo(challenge.message || `OTP sent to ${challenge.phone}.`);
    } catch (err) {
      setError(getApiErrorMessage(err, "Failed to send login OTP."));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSignupSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setInfo("");

    const phoneError = validatePhone(signupPhone);
    if (phoneError) {
      setError(phoneError);
      return;
    }

    const trimmedName = fullName.trim();
    if (!trimmedName) {
      setError("Full name is required.");
      return;
    }
    if (trimmedName.length > 120) {
      setError("Full name must be 120 characters or fewer.");
      return;
    }

    let parsedUnionId: number | null = null;
    if (unionIdInput.trim() !== "") {
      const num = Number(unionIdInput.trim());
      if (!Number.isInteger(num) || num <= 0) {
        setError("Union ID must be a positive whole number.");
        return;
      }
      parsedUnionId = num;
    }

    const payload: UserCreate = {
      role,
      phone: signupPhone.trim(),
      full_name: trimmedName,
      preferred_language: preferredLanguage,
      has_smartphone: hasSmartphone,
      union_id: parsedUnionId,
    };

    setSubmitting(true);
    try {
      const challenge = await authApi.signup(payload);
      setOtpChallenge(challenge);
      setOtpCode("");
      setInfo(challenge.message || `OTP sent to ${challenge.phone}.`);
    } catch (err) {
      setError(getApiErrorMessage(err, "Failed to create account."));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleOtpVerify(e: FormEvent) {
    e.preventDefault();
    if (!otpChallenge) return;

    setError("");
    setInfo("");

    const cleanOtp = otpCode.trim();
    if (cleanOtp.length < 4) {
      setError("Please enter the verification code.");
      return;
    }

    setSubmitting(true);
    try {
      const authResult = await authApi.verifyOtp({
        phone: otpChallenge.phone,
        otp: cleanOtp,
        purpose: otpChallenge.purpose,
      });
      setInfo("Verification successful! Redirecting...");
      onSuccess?.(authResult.access_token, authResult.user);
    } catch (err) {
      setError(getApiErrorMessage(err, "Invalid or expired OTP."));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResendOtp() {
    if (!otpChallenge || resending) return;
    setError("");
    setInfo("");
    setResending(true);
    try {
      const refreshed = await authApi.resendOtp(
        otpChallenge.phone,
        otpChallenge.purpose,
      );
      setOtpChallenge(refreshed);
      setInfo(refreshed.message || `A new OTP was sent to ${otpChallenge.phone}.`);
    } catch (err) {
      setError(getApiErrorMessage(err, "Could not resend OTP."));
    } finally {
      setResending(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/40 px-4 py-10">
      <div className="w-full max-w-md rounded-xl border bg-card p-6 shadow-sm sm:p-8">
        <div className="mb-6 text-center">
          <h1 className="text-2xl font-bold tracking-tight">Biponi</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {otpChallenge
              ? "Verify your phone number to continue"
              : activeTab === "login"
                ? "Sign in with your mobile number"
                : "Create your account"}
          </p>
        </div>

        {otpChallenge ? (
          <form onSubmit={handleOtpVerify} className="space-y-4">
            <div className="rounded-lg border bg-muted/50 p-3 text-sm">
              <div className="flex items-center gap-2 font-medium">
                <ShieldCheck className="size-4 text-primary" />
                <span>OTP Verification</span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Code sent to <strong className="text-foreground">{otpChallenge.phone}</strong>{" "}
                ({otpChallenge.purpose === "signup" ? "Sign up" : "Login"})
              </p>
            </div>

            <div>
              <label
                htmlFor="otp-input"
                className="mb-1.5 block text-sm font-medium"
              >
                Verification Code (OTP)
              </label>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute left-3 top-2.5 size-4 text-muted-foreground" />
                <input
                  id="otp-input"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
                  placeholder="Enter 6-digit OTP"
                  className="w-full rounded-md border bg-background py-2 pl-9 pr-3 text-sm tracking-widest outline-none focus:ring-2 focus:ring-primary"
                />
              </div>
            </div>

            {error && (
              <p role="alert" className="text-xs font-medium text-destructive">
                {error}
              </p>
            )}
            {info && !error && (
              <p role="status" className="text-xs font-medium text-primary">
                {info}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="flex w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition hover:opacity-95 disabled:opacity-50"
            >
              {submitting && <Loader2 className="size-4 animate-spin" />}
              Verify & Continue
            </button>

            <div className="flex items-center justify-between pt-1 text-xs">
              <button
                type="button"
                onClick={() => {
                  setOtpChallenge(null);
                  setOtpCode("");
                  setError("");
                  setInfo("");
                }}
                className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
              >
                <ArrowLeft className="size-3.5" />
                Change phone / Back
              </button>

              <button
                type="button"
                onClick={handleResendOtp}
                disabled={resending}
                className="font-medium text-primary hover:underline disabled:opacity-50"
              >
                {resending ? "Resending..." : "Resend OTP"}
              </button>
            </div>
          </form>
        ) : (
          <>
            <div
              role="tablist"
              aria-label="Authentication tabs"
              className="mb-6 grid grid-cols-2 rounded-lg bg-muted p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "login"}
                onClick={() => switchTab("login")}
                className={`rounded-md py-2 text-sm font-medium transition ${
                  activeTab === "login"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Login
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "signup"}
                onClick={() => switchTab("signup")}
                className={`rounded-md py-2 text-sm font-medium transition ${
                  activeTab === "signup"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Sign Up
              </button>
            </div>

            {activeTab === "login" ? (
              <form onSubmit={handleLoginSubmit} className="space-y-4">
                <div>
                  <label
                    htmlFor="login-phone"
                    className="mb-1.5 block text-sm font-medium"
                  >
                    Phone Number
                  </label>
                  <div className="relative">
                    <Phone className="pointer-events-none absolute left-3 top-2.5 size-4 text-muted-foreground" />
                    <input
                      id="login-phone"
                      type="tel"
                      maxLength={15}
                      required
                      value={loginPhone}
                      onChange={(e) => setLoginPhone(e.target.value)}
                      placeholder="+8801712345678"
                      className="w-full rounded-md border bg-background py-2 pl-9 pr-3 text-sm outline-none focus:ring-2 focus:ring-primary"
                    />
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Format: +8801[3-9]XXXXXXXX
                  </p>
                </div>

                {error && (
                  <p role="alert" className="text-xs font-medium text-destructive">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="flex w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition hover:opacity-95 disabled:opacity-50"
                >
                  {submitting && <Loader2 className="size-4 animate-spin" />}
                  Send OTP
                </button>
              </form>
            ) : (
              <form onSubmit={handleSignupSubmit} className="space-y-4">
                <div>
                  <label
                    htmlFor="signup-role"
                    className="mb-1.5 block text-sm font-medium"
                  >
                    Role
                  </label>
                  <select
                    id="signup-role"
                    value={role}
                    onChange={(e) => setRole(e.target.value as UserRole)}
                    className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
                  >
                    <option value="farmer">Farmer</option>
                    <option value="buyer">Buyer</option>
                    <option value="driver">Driver</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="signup-full-name"
                    className="mb-1.5 block text-sm font-medium"
                  >
                    Full Name
                  </label>
                  <input
                    id="signup-full-name"
                    type="text"
                    maxLength={120}
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Enter your full name"
                    className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>

                <div>
                  <label
                    htmlFor="signup-phone"
                    className="mb-1.5 block text-sm font-medium"
                  >
                    Phone Number
                  </label>
                  <div className="relative">
                    <Phone className="pointer-events-none absolute left-3 top-2.5 size-4 text-muted-foreground" />
                    <input
                      id="signup-phone"
                      type="tel"
                      maxLength={15}
                      required
                      value={signupPhone}
                      onChange={(e) => setSignupPhone(e.target.value)}
                      placeholder="+8801712345678"
                      className="w-full rounded-md border bg-background py-2 pl-9 pr-3 text-sm outline-none focus:ring-2 focus:ring-primary"
                    />
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Format: +8801[3-9]XXXXXXXX
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="signup-language"
                      className="mb-1.5 block text-sm font-medium"
                    >
                      Preferred Language
                    </label>
                    <select
                      id="signup-language"
                      value={preferredLanguage}
                      onChange={(e) =>
                        setPreferredLanguage(e.target.value as Language)
                      }
                      className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
                    >
                      <option value="bn">Bangla (bn)</option>
                      <option value="en">English (en)</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="signup-union-id"
                      className="mb-1.5 block text-sm font-medium"
                    >
                      Union ID (Optional)
                    </label>
                    <input
                      id="signup-union-id"
                      type="number"
                      min={1}
                      step={1}
                      value={unionIdInput}
                      onChange={(e) => setUnionIdInput(e.target.value)}
                      placeholder="e.g. 101"
                      className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
                    />
                  </div>
                </div>

                <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border p-3 text-sm">
                  <input
                    type="checkbox"
                    checked={hasSmartphone}
                    onChange={(e) => setHasSmartphone(e.target.checked)}
                    className="size-4 rounded border-input accent-primary"
                  />
                  <span>I use a smartphone</span>
                </label>

                {error && (
                  <p role="alert" className="text-xs font-medium text-destructive">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="flex w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition hover:opacity-95 disabled:opacity-50"
                >
                  {submitting ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <UserPlus className="size-4" />
                  )}
                  Create Account & Send OTP
                </button>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
}