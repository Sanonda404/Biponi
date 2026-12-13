import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, CheckCircle2, Loader2, LogOut, Lock, Save } from "lucide-react";
import { Button } from "../components/ui/button";
import { useLanguage } from "../components/language-context";
import { BuyerShell } from "../components/buyer/BuyerShell";
import { useAuth } from "../hooks/use-auth";
import { authApi, type ApiUser, type BuyerProfile, type BuyerType } from "../lib/api";
import {
  BUYER_LIMITS,
  BUYER_TYPES,
  buyerAccountChanges,
  buyerAccountForm,
  fieldClass as field,
  type BuyerAccountForm,
} from "../lib/buyer";
import { formatDate } from "../lib/marketplace-query";
import { formatBangladeshPhone } from "../lib/phone";

function ReadOnly({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-medium">{label}</dt>
      <dd className="mt-1 flex items-center gap-2 rounded-md border bg-muted px-3 py-2 text-sm text-muted-foreground">
        <Lock className="size-3.5 shrink-0" />
        {value}
      </dd>
    </div>
  );
}

function SettingsForm({ user, profile }: { user: ApiUser; profile: BuyerProfile | null }) {
  const { t } = useLanguage();
  const { applyAccount, logout } = useAuth();
  const [form, setForm] = useState<BuyerAccountForm>(() => buyerAccountForm(user, profile));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const set = <K extends keyof BuyerAccountForm>(key: K, value: BuyerAccountForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setSaved(false);
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const changes = buyerAccountChanges(user, profile, form);
    if (typeof changes === "string") {
      setError(changes);
      return;
    }
    setError("");
    if (!changes.account && !changes.profile) {
      setSaved(true);
      return;
    }
    setSaving(true);
    try {
      // Each response is stored at once, so a later failure never hides an earlier save.
      if (changes.account) applyAccount(await authApi.updateMe(changes.account));
      if (changes.profile) applyAccount(await authApi.updateProfile(changes.profile));
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-6 rounded-lg border bg-card p-6 shadow-sm sm:p-8" noValidate>
      <div>
        <h1 className="font-display text-3xl font-bold">{t("Account settings")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("Keep your business details up to date for farmers and deliveries.")}
        </p>
      </div>

      <dl className="grid gap-4 sm:grid-cols-3">
        <ReadOnly label={t("Phone number")} value={t(formatBangladeshPhone(user.phone))} />
        <ReadOnly label={t("Account type")} value={t("Buyer")} />
        <ReadOnly label={t("Member since")} value={t(formatDate(user.created_at))} />
      </dl>
      <p className="-mt-3 text-xs text-muted-foreground">
        {t("Your phone number and account type cannot be changed. To sell crops, register a separate farmer account with another phone number.")}
      </p>

      <fieldset className="grid gap-4 border-t pt-4 sm:grid-cols-2">
        <legend className="text-sm font-semibold">{t("Personal details")}</legend>
        <label className="block text-xs font-medium">
          {t("Full name")}
          <input
            required
            autoComplete="name"
            minLength={BUYER_LIMITS.fullNameMin}
            maxLength={BUYER_LIMITS.fullNameMax}
            value={form.fullName}
            onChange={(e) => set("fullName", e.target.value)}
            className={`${field} mt-1`}
          />
        </label>
        <label className="block text-xs font-medium">
          {t("Preferred language")}
          <select
            value={form.preferredLanguage}
            onChange={(e) => set("preferredLanguage", e.target.value === "en" ? "en" : "bn")}
            className={`${field} mt-1`}
          >
            <option value="bn">বাংলা</option>
            <option value="en">English</option>
          </select>
        </label>
      </fieldset>

      <fieldset className="grid gap-4 border-t pt-4 sm:grid-cols-2">
        <legend className="text-sm font-semibold">{t("Business details")}</legend>
        <label className="block text-xs font-medium">
          {t("Business name")}
          <input
            maxLength={BUYER_LIMITS.businessName}
            value={form.businessName}
            onChange={(e) => set("businessName", e.target.value)}
            className={`${field} mt-1`}
          />
        </label>
        <label className="block text-xs font-medium">
          {t("Buyer type")}
          <select
            value={form.buyerType}
            onChange={(e) => set("buyerType", e.target.value as BuyerType | "")}
            className={`${field} mt-1`}
          >
            <option value="">{t("নির্বাচন করুন")}</option>
            {BUYER_TYPES.map((type) => (
              <option key={type.value} value={type.value}>
                {t(type.label)}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs font-medium">
          {t("Trade license number")}
          <input
            maxLength={BUYER_LIMITS.tradeLicense}
            value={form.tradeLicense}
            onChange={(e) => set("tradeLicense", e.target.value)}
            className={`${field} mt-1`}
          />
        </label>
        <label className="block text-xs font-medium sm:col-span-2">
          {t("Delivery address")}
          <textarea
            rows={2}
            maxLength={BUYER_LIMITS.deliveryAddress}
            value={form.deliveryAddress}
            onChange={(e) => set("deliveryAddress", e.target.value)}
            className={`${field} mt-1`}
          />
        </label>
      </fieldset>

      {error && (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {t(error)}
        </p>
      )}
      {saved && !error && (
        <p role="status" className="flex items-center gap-2 rounded-md bg-primary/10 px-3 py-2 text-sm text-primary">
          <CheckCircle2 className="size-4" />
          {t("Your account has been saved.")}
        </p>
      )}

      <div className="flex flex-col-reverse gap-3 border-t pt-5 sm:flex-row sm:items-center sm:justify-between">
        <Button type="button" variant="ghost" onClick={() => void logout()} disabled={saving}>
          <LogOut />
          {t("Logout")}
        </Button>
        <Button type="submit" size="lg" disabled={saving}>
          {saving ? <Loader2 className="animate-spin" /> : <Save />}
          {t(saving ? "Saving…" : "Save changes")}
        </Button>
      </div>
    </form>
  );
}

/** /account — the buyer's own account and business details. */
export function AccountSettingsPage() {
  const { t } = useLanguage();
  const { state } = useAuth();
  if (state.status !== "authenticated") return null;
  const profile = state.profile && "business_name" in state.profile ? (state.profile as BuyerProfile) : null;

  return (
    <BuyerShell>
      <main className="mx-auto max-w-2xl space-y-5 px-4 py-6">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          <ArrowLeft className="size-4" />
          {t("Back to marketplace")}
        </Link>
        <SettingsForm key={state.user.user_id} user={state.user} profile={profile} />
      </main>
    </BuyerShell>
  );
}
