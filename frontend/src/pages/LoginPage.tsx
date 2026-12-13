
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { REGEXP_ONLY_DIGITS } from "input-otp";
import {
  RecaptchaVerifier,
  signInWithPhoneNumber,
  type ConfirmationResult,
} from "firebase/auth";
import {
  ArrowLeft,
  Leaf,
  Loader2,
  MessageSquareText,
  Phone,
  ShieldCheck,
  Sprout,
} from "lucide-react";

import { auth } from "../lib/firebase";
import { firebaseAuthErrorMessage } from "../lib/auth-errors";
import {
  formatBangladeshPhone,
  normalizeBangladeshPhone,
} from "../lib/phone";

import { Button } from "../components/ui/button";
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
} from "../components/ui/input-otp";
import { LanguageSelect, useLanguage } from "../components/language-context";
import { field } from "../components/market-ui";

const OTP_LENGTH = 6;
const RESEND_COOLDOWN_SECONDS = 60;
const INVALID_PHONE =
  "Enter a valid Bangladeshi mobile number (01XXXXXXXXX).";

type Step = "phone" | "otp";

export function LoginPage() {
  const { t, language } = useLanguage();

  const [step, setStep] = useState<Step>("phone");
  const [phoneInput, setPhoneInput] = useState("");
  const [phone, setPhone] = useState<string | null>(null);
  const [code, setCode] = useState("");

  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState("");
  const [cooldown, setCooldown] = useState(0);

  const recaptchaHost = useRef<HTMLDivElement>(null);
  const verifier = useRef<RecaptchaVerifier | null>(null);

  const confirmation = useRef<ConfirmationResult | null>(null);
  const busy = useRef(false);

  // Initialize one verifier and reuse it for all OTP requests.
  function getVerifier(): RecaptchaVerifier {
    if (verifier.current) {
      return verifier.current;
    }

    const host = recaptchaHost.current;

    if (!host) {
      throw new Error("reCAPTCHA container is not mounted");
    }

    verifier.current = new RecaptchaVerifier(auth, host, {
      size: "invisible",
    });

    return verifier.current;
  }

  // Clean up when the component unmounts.
  useEffect(() => {
    return () => {
      verifier.current?.clear();
      verifier.current = null;
    };
  }, []);

  // OTP resend cooldown.
  useEffect(() => {
    if (cooldown <= 0) return;

    const timer = window.setTimeout(
      () => setCooldown((seconds) => seconds - 1),
      1000
    );

    return () => window.clearTimeout(timer);
  }, [cooldown]);

  async function sendCode(target: string) {
    if (busy.current) return;

    busy.current = true;
    setSending(true);
    setError("");

    try {
      auth.languageCode = language;

      const appVerifier = getVerifier();

      const result = await signInWithPhoneNumber(
        auth,
        target,
        appVerifier
      );

      confirmation.current = result;

      setPhone(target);
      setCode("");
      setStep("otp");
      setCooldown(RESEND_COOLDOWN_SECONDS);
    } catch (err) {
      console.error("Firebase authentication error:", err);

      if (err instanceof Error) {
        console.error("Error message:", err.message);
        console.error("Error code:", (err as any).code);
      }

      setError(firebaseAuthErrorMessage(err));
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  function submitPhone(e: FormEvent) {
    e.preventDefault();

    const normalized = normalizeBangladeshPhone(phoneInput);

    if (!normalized) {
      setError(INVALID_PHONE);
      return;
    }

    void sendCode(normalized);
  }

  async function verifyCode(value: string) {
    if (
      busy.current ||
      value.length !== OTP_LENGTH ||
      !confirmation.current
    ) {
      return;
    }

    busy.current = true;
    setVerifying(true);
    setError("");

    try {
      // Firebase fires onIdTokenChanged after successful authentication.
      // AuthProvider handles the Biponi session.
      await confirmation.current.confirm(value);
    } catch (err) {
      console.error("OTP verification error:", err);

      setCode("");
      setError(firebaseAuthErrorMessage(err));
    } finally {
      busy.current = false;
      setVerifying(false);
    }
  }

  function changeNumber() {
    if (busy.current) return;

    confirmation.current = null;

    setStep("phone");
    setCode("");
    setError("");
    setCooldown(0);
  }

  return (
    <div className="flex min-h-screen flex-col bg-secondary/40">
      <header className="mx-auto flex w-full max-w-7xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <Link
          to="/login"
          className="flex items-center gap-2.5 text-primary"
          aria-label={t("Biponi home")}
        >
          <span className="flex size-10 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Sprout className="size-6" />
          </span>

          <span className="font-display text-3xl font-bold">
            {t("Biponi")}
          </span>
        </Link>

        <LanguageSelect />
      </header>

      <main className="flex flex-1 items-center justify-center px-4 pb-16 pt-4">
        <section className="w-full max-w-md rounded-lg border bg-card p-6 shadow-sm sm:p-8">
          <p className="mb-2 flex items-center gap-2 text-xs font-medium uppercase text-primary">
            <Leaf className="size-4" />
            {t("Fair farm prices, zero middlemen")}
          </p>

          <h1 className="font-display text-3xl font-bold">
            {t(step === "phone" ? "Sign in to Biponi" : "Verify OTP")}
          </h1>

          {step === "phone" ? (
            <form
              onSubmit={submitPhone}
              className="mt-6 space-y-4"
              noValidate
            >
              <p className="text-sm text-muted-foreground">
                {t(
                  "Enter your mobile number. We will send a 6-digit code by SMS."
                )}
              </p>

              <label className="block text-xs font-medium">
                {t("Phone number")}

                <span className="relative mt-1 block">
                  <Phone className="absolute left-3 top-2.5 size-4 text-muted-foreground" />

                  <input
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    autoFocus
                    required
                    value={phoneInput}
                    onChange={(e) => {
                      setPhoneInput(e.target.value);
                      if (error) setError("");
                    }}
                    placeholder="01XXXXXXXXX"
                    aria-invalid={error === INVALID_PHONE}
                    className={`${field} pl-9 text-base tracking-wide`}
                  />
                </span>
              </label>

              <Button
                type="submit"
                className="w-full"
                size="lg"
                disabled={sending}
              >
                {sending ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <MessageSquareText />
                )}

                {t(sending ? "Sending OTP…" : "Send OTP")}
              </Button>
            </form>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void verifyCode(code);
              }}
              className="mt-6 space-y-5"
            >
              <p className="text-sm text-muted-foreground">
                {t("Enter the 6-digit code sent to")}{" "}
                <strong className="whitespace-nowrap text-foreground">
                  {t(formatBangladeshPhone(phone ?? ""))}
                </strong>
              </p>

              <div className="flex justify-center">
                <InputOTP
                  maxLength={OTP_LENGTH}
                  pattern={REGEXP_ONLY_DIGITS}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  value={code}
                  onChange={(value) => {
                    setCode(value);
                    if (error) setError("");
                  }}
                  onComplete={(value: string) => void verifyCode(value)}
                  disabled={verifying}
                  aria-label={t("One-time code")}
                >
                  <InputOTPGroup>
                    {Array.from({ length: OTP_LENGTH }, (_, index) => (
                      <InputOTPSlot
                        key={index}
                        index={index}
                        className="h-12 w-11 text-lg font-semibold"
                      />
                    ))}
                  </InputOTPGroup>
                </InputOTP>
              </div>

              <Button
                type="submit"
                className="w-full"
                size="lg"
                disabled={verifying || code.length !== OTP_LENGTH}
              >
                {verifying ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <ShieldCheck />
                )}

                {t(verifying ? "Verifying…" : "Verify OTP")}
              </Button>

              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={changeNumber}
                  disabled={verifying || sending}
                >
                  <ArrowLeft />
                  {t("Change number")}
                </Button>

                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  disabled={
                    cooldown > 0 ||
                    sending ||
                    verifying ||
                    !phone
                  }
                  onClick={() => phone && void sendCode(phone)}
                >
                  {sending && <Loader2 className="animate-spin" />}

                  {cooldown > 0
                    ? `${t("Resend OTP in")} ${t(cooldown)} ${t("seconds")}`
                    : t("Resend OTP")}
                </Button>
              </div>
            </form>
          )}

          {error && (
            <p
              role="alert"
              className="mt-4 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {t(error)}
            </p>
          )}

          {/* Permanent reCAPTCHA container */}
          <div ref={recaptchaHost} id="recaptcha-container" />
        </section>
      </main>

      <p className="pb-6 text-center text-xs text-muted-foreground">
        {t("Farmers, buyers and drivers sign in with their mobile number.")}
      </p>
    </div>
  );
}
