import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, CheckCircle2, ChevronRight, Loader2, Lock, LogOut, Save, Star } from "lucide-react";
import { Button } from "../components/ui/button";
import { useLanguage } from "../components/language-context";
import { BuyerShell } from "../components/buyer/BuyerShell";
import { useAuth } from "../hooks/use-auth";
import {
  authApi,
  type ApiUser,
  type BuyerProfile,
  type BuyerType,
  type FarmerProfile,
} from "../lib/api";
import {
  BUYER_LIMITS,
  BUYER_TYPES,
  buyerAccountChanges,
  buyerAccountForm,
  fieldClass as field,
  type BuyerAccountForm,
} from "../lib/buyer";
import {
  FARMER_LIMITS,
  farmerAccountChanges,
  farmerAccountForm,
  parseCropsList,
  type FarmerAccountForm,
} from "../lib/farmer-account";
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

function BuyerSettingsForm({
  user,
  profile,
}: {
  user: ApiUser;
  profile: BuyerProfile | null;
}) {
  const { t } = useLanguage();
  const { applyAccount, logout } = useAuth();
  const [form, setForm] = useState<BuyerAccountForm>(() =>
    buyerAccountForm(user, profile),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const set = <K extends keyof BuyerAccountForm>(
    key: K,
    value: BuyerAccountForm[K],
  ) => {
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
      if (changes.account) applyAccount(await authApi.updateMe(changes.account));
      if (changes.profile)
        applyAccount(await authApi.updateProfile(changes.profile));
      setSaved(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong. Please try again.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="space-y-6 rounded-lg border bg-card p-6 shadow-sm sm:p-8"
      noValidate
    >
      <div>
        <h1 className="font-display text-3xl font-bold">
          {t("Account settings")}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {t(
            "Keep your business details up to date for farmers and deliveries.",
          )}
        </p>
      </div>

      <dl className="grid gap-4 sm:grid-cols-3">
        <ReadOnly
          label={t("Phone number")}
          value={t(formatBangladeshPhone(user.phone))}
        />
        <ReadOnly label={t("Account type")} value={t("Buyer")} />
        <ReadOnly
          label={t("Member since")}
          value={t(formatDate(user.created_at))}
        />
      </dl>
      <p className="-mt-3 text-xs text-muted-foreground">
        {t(
          "Your phone number and account type cannot be changed. To sell crops, register a separate farmer account with another phone number.",
        )}
      </p>

      <fieldset className="grid gap-4 border-t pt-4 sm:grid-cols-2">
        <legend className="text-sm font-semibold">
          {t("Personal details")}
        </legend>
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
            onChange={(e) =>
              set("preferredLanguage", e.target.value === "en" ? "en" : "bn")
            }
            className={`${field} mt-1`}
          >
            <option value="bn">{t("বাংলা")}</option>
            <option value="en">{t("English")}</option>
          </select>
        </label>
      </fieldset>

      <fieldset className="grid gap-4 border-t pt-4 sm:grid-cols-2">
        <legend className="text-sm font-semibold">
          {t("Business details")}
        </legend>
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
        <p
          role="alert"
          className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {t(error)}
        </p>
      )}
      {saved && !error && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-md bg-primary/10 px-3 py-2 text-sm text-primary"
        >
          <CheckCircle2 className="size-4" />
          {t("Your account has been saved.")}
        </p>
      )}

      <div className="flex flex-col-reverse gap-3 border-t pt-5 sm:flex-row sm:items-center sm:justify-between">
        <Button
          type="button"
          variant="ghost"
          onClick={() => void logout()}
          disabled={saving}
        >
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

function FarmerSettingsForm({
  user,
  profile,
}: {
  user: ApiUser;
  profile: FarmerProfile | null;
}) {
  const { t } = useLanguage();
  const { applyAccount, logout } = useAuth();
  const [form, setForm] = useState<FarmerAccountForm>(() =>
    farmerAccountForm(user, profile),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const set = <K extends keyof FarmerAccountForm>(
    key: K,
    value: FarmerAccountForm[K],
  ) => {
    setForm((f) => ({ ...f, [key]: value }));
    setSaved(false);
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const changes = farmerAccountChanges(user, profile, form);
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
      if (changes.account) applyAccount(await authApi.updateMe(changes.account));
      if (changes.profile)
        applyAccount(await authApi.updateProfile(changes.profile));
      setSaved(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong. Please try again.",
      );
    } finally {
      setSaving(false);
    }
  }

  const parsedCropsPreview = parseCropsList(form.mainCropsInput);

  return (
    <form
      onSubmit={submit}
      className="space-y-6 rounded-lg border bg-card p-6 shadow-sm sm:p-8"
      noValidate
    >
      <div>
        <h1 className="font-display text-3xl font-bold">
          {t("Account settings")}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {t(
            "Keep your farm and crop details up to date for buyers and market insights.",
          )}
        </p>
      </div>

      <dl className="grid gap-4 sm:grid-cols-3">
        <ReadOnly
          label={t("Phone number")}
          value={t(formatBangladeshPhone(user.phone))}
        />
        <ReadOnly label={t("Account type")} value={t("Farmer")} />
        <ReadOnly
          label={t("Member since")}
          value={t(formatDate(user.created_at))}
        />
      </dl>
      <p className="-mt-3 text-xs text-muted-foreground">
        {t(
          "Your phone number and account type cannot be changed. Contact support if you need to update verified records.",
        )}
      </p>

      <fieldset className="grid gap-4 border-t pt-4 sm:grid-cols-2">
        <legend className="text-sm font-semibold">
          {t("Personal details")}
        </legend>

        <label className="block text-xs font-medium">
          {t("Full name")}
          <input
            required
            autoComplete="name"
            minLength={FARMER_LIMITS.fullNameMin}
            maxLength={FARMER_LIMITS.fullNameMax}
            value={form.fullName}
            onChange={(e) => set("fullName", e.target.value)}
            className={`${field} mt-1`}
          />
        </label>

        <label className="block text-xs font-medium">
          {t("Preferred language")}
          <select
            value={form.preferredLanguage}
            onChange={(e) =>
              set("preferredLanguage", e.target.value === "en" ? "en" : "bn")
            }
            className={`${field} mt-1`}
          >
            <option value="bn">{t("বাংলা")}</option>
            <option value="en">{t("English")}</option>
          </select>
        </label>

        <label className="block text-xs font-medium">
          {t("Union ID")}
          <input
            type="number"
            min={1}
            step={1}
            value={form.unionId}
            onChange={(e) => set("unionId", e.target.value)}
            placeholder={t("e.g. 101")}
            className={`${field} mt-1`}
          />
        </label>

        <div className="flex items-end">
          <label className="flex w-full cursor-pointer items-center gap-2.5 rounded-md border bg-background px-3 py-2 text-xs font-medium">
            <input
              type="checkbox"
              checked={form.hasSmartphone}
              onChange={(e) => set("hasSmartphone", e.target.checked)}
              className="size-4 rounded border-input accent-primary"
            />
            <span>{t("I use a smartphone")}</span>
          </label>
        </div>
      </fieldset>

      <fieldset className="grid gap-4 border-t pt-4 sm:grid-cols-2">
        <legend className="text-sm font-semibold">{t("Farm details")}</legend>

        <label className="block text-xs font-medium">
          {t("Land size (decimal)")}
          <input
            type="number"
            min="0"
            step="0.01"
            value={form.landSizeDecimal}
            onChange={(e) => set("landSizeDecimal", e.target.value)}
            placeholder={t("e.g. 150.00")}
            className={`${field} mt-1`}
          />
        </label>

        <div className="flex items-end">
          <label className="flex w-full cursor-pointer items-center gap-2.5 rounded-md border bg-background px-3 py-2 text-xs font-medium">
            <input
              type="checkbox"
              checked={form.usesInformalCredit}
              onChange={(e) => set("usesInformalCredit", e.target.checked)}
              className="size-4 rounded border-input accent-primary"
            />
            <span>{t("Uses informal credit (দাদন / মহাজন)")}</span>
          </label>
        </div>

        <label className="block text-xs font-medium sm:col-span-2">
          {t("Main crops (comma-separated)")}
          <input
            type="text"
            value={form.mainCropsInput}
            onChange={(e) => set("mainCropsInput", e.target.value)}
            placeholder={t("e.g. বোরো ধান, আলু, টমেটো")}
            className={`${field} mt-1`}
          />
          {parsedCropsPreview.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {parsedCropsPreview.map((crop) => (
                <span
                  key={crop}
                  className="rounded-md bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground"
                >
                  {t(crop)}
                </span>
              ))}
            </div>
          )}
        </label>
      </fieldset>

      {error && (
        <p
          role="alert"
          className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {t(error)}
        </p>
      )}
      {saved && !error && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-md bg-primary/10 px-3 py-2 text-sm text-primary"
        >
          <CheckCircle2 className="size-4" />
          {t("Your account has been saved.")}
        </p>
      )}

      <div className="flex flex-col-reverse gap-3 border-t pt-5 sm:flex-row sm:items-center sm:justify-between">
        <Button
          type="button"
          variant="ghost"
          onClick={() => void logout()}
          disabled={saving}
        >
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

/** /account — account and profile settings for farmers and buyers. */
export function AccountSettingsPage() {
  const { t } = useLanguage();
  const { state } = useAuth();
  if (state.status !== "authenticated") return null;

  const isFarmer = state.user.role === "farmer";
  const backPath = isFarmer ? "/farmer-dashboard" : "/";
  const backLabel = isFarmer ? "Back to dashboard" : "Back to marketplace";

  const farmerProfile =
    isFarmer && state.profile && "land_size_decimal" in state.profile
      ? (state.profile as FarmerProfile)
      : null;

  const buyerProfile =
    !isFarmer && state.profile && "business_name" in state.profile
      ? (state.profile as BuyerProfile)
      : null;

  return (
    <BuyerShell>
      <main className="mx-auto max-w-2xl space-y-5 px-4 py-6">
        <Link
          to={backPath}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          <ArrowLeft className="size-4" />
          {t(backLabel)}
        </Link>

        {/* Milestone 7: reviews received and written, community badges */}
        <Link
          to="/reputation"
          className="flex items-center gap-3 rounded-lg border bg-card p-4 transition-colors hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Star className="size-5 shrink-0 fill-amber-500 text-amber-500" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">{t("My reputation")}</span>
            <span className="block text-xs text-muted-foreground">
              {t("Your rating, community badges and the reviews you received and wrote.")}
            </span>
          </span>
          <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
        </Link>

        {isFarmer ? (
          <FarmerSettingsForm
            key={state.user.user_id}
            user={state.user}
            profile={farmerProfile}
          />
        ) : (
          <BuyerSettingsForm
            key={state.user.user_id}
            user={state.user}
            profile={buyerProfile}
          />
        )}
      </main>
    </BuyerShell>
  );
}