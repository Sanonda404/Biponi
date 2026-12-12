import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { REGEXP_ONLY_DIGITS } from "input-otp";
import {
  RecaptchaVerifier,
  signInWithPhoneNumber,
  type ConfirmationResult,
} from "firebase/auth";
import { ArrowLeft, Leaf, Loader2, MessageSquareText, Phone, ShieldCheck, Sprout } from "lucide-react";
import { auth } from "../lib/firebase";
import { firebaseAuthErrorMessage } from "../lib/auth-errors";
import { formatBangladeshPhone, normalizeBangladeshPhone } from "../lib/phone";
import { Button } from "../components/ui/button";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "../components/ui/input-otp";
import { LanguageSelect, useLanguage } from "../components/language-context";
import { field } from "../components/market-ui";

const OTP_LENGTH = 6;
const RESEND_COOLDOWN_SECONDS = 60;
const INVALID_PHONE = "Enter a valid Bangladeshi mobile number (01XXXXXXXXX).";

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
  // Synchronous guard: state updates are async, so double clicks could slip through.
  const busy = useRef(false);

  function clearVerifier() {
    verifier.current?.clear();
    verifier.current = null;
    recaptchaHost.current?.replaceChildren();
  }

  // The verifier is created lazily on submit (never in an effect), so React StrictMode's
  // double mount cannot create two widgets. Clean up when the page goes away.
  useEffect(() => clearVerifier, []);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((seconds) => seconds - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  function freshVerifier(): RecaptchaVerifier {
    // An invisible reCAPTCHA token is single-use: start from a clean widget every send.
    clearVerifier();
    const host = recaptchaHost.current;
    if (!host) throw new Error("reCAPTCHA container is not mounted");
    const container = document.createElement("div");
    host.replaceChildren(container);
    verifier.current = new RecaptchaVerifier(auth, container, { size: "invisible" });
    return verifier.current;
  }

  async function sendCode(target: string) {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setError("");
    try {
      auth.languageCode = language; // SMS in the language the person is using
      confirmation.current = await signInWithPhoneNumber(auth, target, freshVerifier());
      setPhone(target);
      setCode("");
      setStep("otp");
      setCooldown(RESEND_COOLDOWN_SECONDS);
    } catch (err) {
      clearVerifier();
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
    if (busy.current || value.length !== OTP_LENGTH || !confirmation.current) return;
    busy.current = true;
    setVerifying(true);
    setError("");
    try {
      // On success Firebase fires onIdTokenChanged; AuthProvider then loads the Biponi
      // session and the route guard moves on to /register or the marketplace.
      await confirmation.current.confirm(value);
    } catch (err) {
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
    clearVerifier();
    setStep("phone");
    setCode("");
    setError("");
    setCooldown(0);
  }

  return (
    <div className="flex min-h-screen flex-col bg-secondary/40">
      <header className="mx-auto flex w-full max-w-7xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <Link to="/login" className="flex items-center gap-2.5 text-primary" aria-label={t("Biponi home")}>
          <span className="flex size-10 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Sprout className="size-6" />
          </span>
          <span className="font-display text-3xl font-bold">{t("Biponi")}</span>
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
            <form onSubmit={submitPhone} className="mt-6 space-y-4" noValidate>
              <p className="text-sm text-muted-foreground">
                {t("Enter your mobile number. We will send a 6-digit code by SMS.")}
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
              <Button type="submit" className="w-full" size="lg" disabled={sending}>
                {sending ? <Loader2 className="animate-spin" /> : <MessageSquareText />}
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
                      <InputOTPSlot key={index} index={index} className="h-12 w-11 text-lg font-semibold" />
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
                {verifying ? <Loader2 className="animate-spin" /> : <ShieldCheck />}
                {t(verifying ? "Verifying…" : "Verify OTP")}
              </Button>
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <Button type="button" variant="ghost" size="sm" onClick={changeNumber} disabled={verifying || sending}>
                  <ArrowLeft />
                  {t("Change number")}
                </Button>
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  disabled={cooldown > 0 || sending || verifying || !phone}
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
            <p role="alert" className="mt-4 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {t(error)}
            </p>
          )}

          {/* Invisible reCAPTCHA widgets are mounted here, one per OTP request. */}
          <div ref={recaptchaHost} />
        </section>
      </main>

      <p className="pb-6 text-center text-xs text-muted-foreground">
        {t("Farmers, buyers and drivers sign in with their mobile number.")}
      </p>
    </div>
  );
}
