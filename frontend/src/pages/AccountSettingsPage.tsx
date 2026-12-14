import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import axios from "axios";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  Save,
  Star,
} from "lucide-react";
import { Button } from "../components/ui/button";
import { useLanguage } from "../components/language-context";
import { BuyerShell } from "../components/buyer/BuyerShell";
import { useAuth } from "../hooks/use-auth";
import { api } from "../api/api";
import {
  authApi,
  type ApiUser,
  type BuyerProfile,
  type BuyerType,
  type DriverProfile,
  type FarmerProfile,
  type VehicleType,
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

interface GeoOption {
  id: number | string;
  en: string;
  bn: string;
}

export interface UserAddress {
  division_en: string;
  division_bn: string;
  district_en: string;
  district_bn: string;
  upazila_en: string;
  upazila_bn: string;
  union_en?: string | null;
  union_bn?: string | null;
}

type AccountUser = ApiUser & {
  upazila_id?: number | null;
};

interface DriverSettingsFormState {
  fullName: string;
  preferredLanguage: "bn" | "en";
  hasSmartphone: boolean;
  upazilaId: string;
  unionId: string;
  licenseNo: string;
  vehicleType: VehicleType | "";
  vehicleRegNo: string;
  capacityKg: string;
  isAvailable: boolean;
}

const VEHICLE_OPTIONS: { value: VehicleType; label: string }[] = [
  { value: "pickup", label: "Pickup" },
  { value: "mini_truck", label: "Mini truck" },
  { value: "truck", label: "Truck" },
  { value: "van", label: "Van" },
];

function isCanceled(err: unknown): boolean {
  return (
    axios.isCancel(err) ||
    (err instanceof Error && err.name === "CanceledError")
  );
}

function localizedGeoName(item: GeoOption, lang: string): string {
  return lang === "bn" ? item.bn || item.en : item.en || item.bn;
}

function formatCurrentAddressText(
  address: UserAddress | null | undefined,
  lang: string,
  t: (key: string) => string,
): string {
  if (!address) return t("Address not available");

  const pick = (en?: string | null, bn?: string | null) =>
    lang === "bn" ? bn || en || "" : en || bn || "";

  const parts = [
    pick(address.union_en, address.union_bn),
    pick(address.upazila_en, address.upazila_bn),
    pick(address.district_en, address.district_bn),
    pick(address.division_en, address.division_bn),
  ].filter(Boolean);

  return parts.length > 0 ? parts.join(", ") : t("Address not available");
}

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

function CurrentAddressSection({
  address,
  initialUpazilaId,
  initialUnionId,
  upazilaId,
  unionId,
  onChange,
  disabled = false,
}: {
  address: UserAddress | null | undefined;
  initialUpazilaId: string;
  initialUnionId: string;
  upazilaId: string;
  unionId: string;
  onChange: (next: { upazilaId: string; unionId: string }) => void;
  disabled?: boolean;
}) {
  const { t, language } = useLanguage();
  const [editingAddress, setEditingAddress] = useState(false);

  const [divisions, setDivisions] = useState<GeoOption[]>([]);
  const [districts, setDistricts] = useState<GeoOption[]>([]);
  const [upazilas, setUpazilas] = useState<GeoOption[]>([]);
  const [unions, setUnions] = useState<GeoOption[]>([]);

  const [divisionId, setDivisionId] = useState("");
  const [districtId, setDistrictId] = useState("");

  const [loadingDivisions, setLoadingDivisions] = useState(false);
  const [loadingDistricts, setLoadingDistricts] = useState(false);
  const [loadingUpazilas, setLoadingUpazilas] = useState(false);
  const [loadingUnions, setLoadingUnions] = useState(false);

  useEffect(() => {
    if (!editingAddress) return;
    const controller = new AbortController();
    setLoadingDivisions(true);
    api
      .get<GeoOption[]>("/api/geography/divisions", { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted && Array.isArray(data)) {
          setDivisions(data);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted && !isCanceled(err)) {
          setDivisions([]);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingDivisions(false);
      });
    return () => controller.abort();
  }, [editingAddress]);

  useEffect(() => {
    if (!editingAddress || !divisionId) {
      setDistricts([]);
      return;
    }
    const controller = new AbortController();
    setLoadingDistricts(true);
    api
      .get<GeoOption[]>("/api/geography/districts", {
        params: { division_id: divisionId },
        signal: controller.signal,
      })
      .then(({ data }) => {
        if (!controller.signal.aborted && Array.isArray(data)) {
          setDistricts(data);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted && !isCanceled(err)) {
          setDistricts([]);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingDistricts(false);
      });
    return () => controller.abort();
  }, [editingAddress, divisionId]);

  useEffect(() => {
    if (!editingAddress || !districtId) {
      setUpazilas([]);
      return;
    }
    const controller = new AbortController();
    setLoadingUpazilas(true);
    api
      .get<GeoOption[]>("/api/geography/upazilas", {
        params: { district_id: districtId },
        signal: controller.signal,
      })
      .then(({ data }) => {
        if (!controller.signal.aborted && Array.isArray(data)) {
          setUpazilas(data);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted && !isCanceled(err)) {
          setUpazilas([]);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingUpazilas(false);
      });
    return () => controller.abort();
  }, [editingAddress, districtId]);

  useEffect(() => {
    if (!editingAddress || !upazilaId) {
      setUnions([]);
      return;
    }
    const controller = new AbortController();
    setLoadingUnions(true);
    api
      .get<GeoOption[]>("/api/geography/unions", {
        params: { upazila_id: upazilaId },
        signal: controller.signal,
      })
      .then(({ data }) => {
        if (!controller.signal.aborted && Array.isArray(data)) {
          setUnions(data);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted && !isCanceled(err)) {
          setUnions([]);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingUnions(false);
      });
    return () => controller.abort();
  }, [editingAddress, upazilaId]);

  return (
    <div className="space-y-3 rounded-lg border bg-muted/25 p-4 sm:col-span-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <MapPin className="size-3.5 text-primary" />
            {t("Current address")}
          </span>
          <p className="text-sm font-semibold text-foreground">
            {formatCurrentAddressText(address, language, t)}
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => {
            if (editingAddress) {
              setDivisionId("");
              setDistrictId("");
              onChange({
                upazilaId: initialUpazilaId,
                unionId: initialUnionId,
              });
            }
            setEditingAddress((prev) => !prev);
          }}
        >
          {t(editingAddress ? "Keep current address" : "Update address")}
        </Button>
      </div>

      {editingAddress && (
        <div className="grid gap-3 border-t pt-3 sm:grid-cols-2">
          <label className="block text-xs font-medium">
            {t("Division")}
            <select
              disabled={disabled || loadingDivisions}
              value={divisionId}
              onChange={(e) => {
                setDivisionId(e.target.value);
                setDistrictId("");
                onChange({ upazilaId: "", unionId: "" });
              }}
              className={`${field} mt-1`}
            >
              <option value="">{t("নির্বাচন করুন")}</option>
              {divisions.map((d) => (
                <option key={String(d.id)} value={String(d.id)}>
                  {localizedGeoName(d, language)}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-xs font-medium">
            {t("District")}
            <select
              disabled={disabled || loadingDistricts || !divisionId}
              value={districtId}
              onChange={(e) => {
                setDistrictId(e.target.value);
                onChange({ upazilaId: "", unionId: "" });
              }}
              className={`${field} mt-1`}
            >
              <option value="">{t("নির্বাচন করুন")}</option>
              {districts.map((d) => (
                <option key={String(d.id)} value={String(d.id)}>
                  {localizedGeoName(d, language)}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-xs font-medium">
            {t("Upazila")}
            <select
              disabled={disabled || loadingUpazilas || !districtId}
              value={upazilaId}
              onChange={(e) =>
                onChange({ upazilaId: e.target.value, unionId: "" })
              }
              className={`${field} mt-1`}
            >
              <option value="">{t("নির্বাচন করুন")}</option>
              {upazilas.map((u) => (
                <option key={String(u.id)} value={String(u.id)}>
                  {localizedGeoName(u, language)}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-xs font-medium">
            {t("Union")}
            <select
              disabled={
                disabled || loadingUnions || !upazilaId || unions.length === 0
              }
              value={unionId}
              onChange={(e) => onChange({ upazilaId, unionId: e.target.value })}
              className={`${field} mt-1`}
            >
              <option value="">
                {upazilaId && !loadingUnions && unions.length === 0
                  ? t("No unions listed")
                  : t("নির্বাচন করুন")}
              </option>
              {unions.map((un) => (
                <option key={String(un.id)} value={String(un.id)}>
                  {localizedGeoName(un, language)}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
    </div>
  );
}

function BuyerSettingsForm({
  user,
  profile,
  address,
}: {
  user: AccountUser;
  profile: BuyerProfile | null;
  address: UserAddress | null | undefined;
}) {
  const { t } = useLanguage();
  const { applyAccount, logout } = useAuth();
  const [form, setForm] = useState<BuyerAccountForm>(() =>
    buyerAccountForm(user, profile),
  );
  const initialUpazilaId = user.upazila_id ? String(user.upazila_id) : "";
  const initialUnionId = user.union_id ? String(user.union_id) : "";
  const [upazilaId, setUpazilaId] = useState(initialUpazilaId);
  const [unionId, setUnionId] = useState(initialUnionId);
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

    const currentUpazila = user.upazila_id ?? null;
    const nextUpazila = upazilaId ? Number(upazilaId) : null;
    const nextUnion = unionId ? Number(unionId) : null;
    const areaChanged =
      (nextUpazila !== null && nextUpazila !== currentUpazila) ||
      nextUnion !== (user.union_id ?? null);

    setError("");
    if (!changes.account && !changes.profile && !areaChanged) {
      setSaved(true);
      return;
    }

    setSaving(true);
    try {
      const accountPayload = {
        ...(changes.account ?? {}),
        ...(areaChanged
          ? {
              ...(nextUpazila !== null ? { upazila_id: nextUpazila } : {}),
              union_id: nextUnion,
            }
          : {}),
      };
      if (Object.keys(accountPayload).length > 0) {
        const updated = await authApi.updateMe(
          accountPayload as Parameters<typeof authApi.updateMe>[0],
        );
        applyAccount(updated);
      }
      if (changes.profile) {
        const updated = await authApi.updateProfile(changes.profile);
        applyAccount(updated);
      }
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
          {t("Location & business details")}
        </legend>
        <CurrentAddressSection
          address={address}
          initialUpazilaId={initialUpazilaId}
          initialUnionId={initialUnionId}
          upazilaId={upazilaId}
          unionId={unionId}
          disabled={saving}
          onChange={({ upazilaId: u, unionId: un }) => {
            setUpazilaId(u);
            setUnionId(un);
            setSaved(false);
          }}
        />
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
  address,
}: {
  user: AccountUser;
  profile: FarmerProfile | null;
  address: UserAddress | null | undefined;
}) {
  const { t } = useLanguage();
  const { applyAccount, logout } = useAuth();
  const [form, setForm] = useState<FarmerAccountForm>(() =>
    farmerAccountForm(user, profile),
  );
  const initialUpazilaId = user.upazila_id ? String(user.upazila_id) : "";
  const initialUnionId = user.union_id ? String(user.union_id) : "";
  const [upazilaId, setUpazilaId] = useState(initialUpazilaId);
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

    const currentUpazila = user.upazila_id ?? null;
    const nextUpazila = upazilaId ? Number(upazilaId) : null;
    const nextUnion = form.unionId ? Number(form.unionId) : null;
    const areaChanged =
      (nextUpazila !== null && nextUpazila !== currentUpazila) ||
      nextUnion !== (user.union_id ?? null);

    setError("");
    if (!changes.account && !changes.profile && !areaChanged) {
      setSaved(true);
      return;
    }

    setSaving(true);
    try {
      const accountPayload = {
        ...(changes.account ?? {}),
        ...(areaChanged
          ? {
              ...(nextUpazila !== null ? { upazila_id: nextUpazila } : {}),
              union_id: nextUnion,
            }
          : {}),
      };
      if (Object.keys(accountPayload).length > 0) {
        const updated = await authApi.updateMe(
          accountPayload as Parameters<typeof authApi.updateMe>[0],
        );
        applyAccount(updated);
      }
      if (changes.profile) {
        const updated = await authApi.updateProfile(changes.profile);
        applyAccount(updated);
      }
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

      <fieldset className="grid gap-4 border-t pt-4 sm:grid-cols-2">
        <legend className="text-sm font-semibold">
          {t("Personal details & location")}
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

        <CurrentAddressSection
          address={address}
          initialUpazilaId={initialUpazilaId}
          initialUnionId={initialUnionId}
          upazilaId={upazilaId}
          unionId={form.unionId}
          disabled={saving}
          onChange={({ upazilaId: u, unionId: un }) => {
            setUpazilaId(u);
            set("unionId", un);
          }}
        />

        <div className="flex items-end sm:col-span-2">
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

function DriverSettingsForm({
  user,
  profile,
  address,
}: {
  user: AccountUser;
  profile: DriverProfile | null;
  address: UserAddress | null | undefined;
}) {
  const { t } = useLanguage();
  const { applyAccount, logout } = useAuth();
  console.log(address)

  const initialUpazilaId = user.upazila_id ? String(user.upazila_id) : "";
  const initialUnionId = user.union_id ? String(user.union_id) : "";

  const [form, setForm] = useState<DriverSettingsFormState>(() => ({
    fullName: user.full_name ?? "",
    preferredLanguage: user.preferred_language === "en" ? "en" : "bn",
    hasSmartphone: Boolean(user.has_smartphone ?? true),
    upazilaId: initialUpazilaId,
    unionId: initialUnionId,
    licenseNo: profile?.license_no ?? "",
    vehicleType: (profile?.vehicle_type as VehicleType | "") ?? "",
    vehicleRegNo: profile?.vehicle_reg_no ?? "",
    capacityKg:
      profile?.capacity_kg !== null && profile?.capacity_kg !== undefined
        ? String(profile.capacity_kg)
        : "",
    isAvailable: Boolean(profile?.is_available ?? true),
  }));

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const set = <K extends keyof DriverSettingsFormState>(
    key: K,
    value: DriverSettingsFormState[K],
  ) => {
    setForm((f) => ({ ...f, [key]: value }));
    setSaved(false);
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;

    const trimmedName = form.fullName.trim();
    if (trimmedName.length < 2) {
      setError("Enter your full name.");
      return;
    }

    const parsedCapacity =
      form.capacityKg.trim() === "" ? null : Number(form.capacityKg);
    if (
      parsedCapacity !== null &&
      (!Number.isFinite(parsedCapacity) || parsedCapacity < 0)
    ) {
      setError("Enter a valid capacity in kg.");
      return;
    }

    const nextUpazila = form.upazilaId ? Number(form.upazilaId) : null;
    const nextUnion = form.unionId ? Number(form.unionId) : null;
    const currentUpazila = user.upazila_id ?? null;

    const accountChanges: Record<string, unknown> = {};
    if (trimmedName !== user.full_name) accountChanges.full_name = trimmedName;
    if (form.preferredLanguage !== user.preferred_language) {
      accountChanges.preferred_language = form.preferredLanguage;
    }
    if (form.hasSmartphone !== Boolean(user.has_smartphone)) {
      accountChanges.has_smartphone = form.hasSmartphone;
    }
    if (nextUpazila !== null && nextUpazila !== currentUpazila) {
      accountChanges.upazila_id = nextUpazila;
    }
    if (nextUnion !== (user.union_id ?? null)) {
      accountChanges.union_id = nextUnion;
    }

    const nextLicense = form.licenseNo.trim() || null;
    const nextVehicleType = form.vehicleType || null;
    const nextReg = form.vehicleRegNo.trim() || null;

    const profileChanged =
      nextLicense !== (profile?.license_no ?? null) ||
      nextVehicleType !== (profile?.vehicle_type ?? null) ||
      nextReg !== (profile?.vehicle_reg_no ?? null) ||
      parsedCapacity !==
        (profile?.capacity_kg !== null && profile?.capacity_kg !== undefined
          ? Number(profile.capacity_kg)
          : null) ||
      form.isAvailable !== Boolean(profile?.is_available ?? true);

    setError("");
    if (Object.keys(accountChanges).length === 0 && !profileChanged) {
      setSaved(true);
      return;
    }

    setSaving(true);
    try {
      if (Object.keys(accountChanges).length > 0) {
        const updated = await authApi.updateMe(
          accountChanges as Parameters<typeof authApi.updateMe>[0],
        );
        applyAccount(updated);
      }
      if (profileChanged) {
        const updated = await authApi.updateProfile({
          license_no: nextLicense,
          vehicle_type: nextVehicleType,
          vehicle_reg_no: nextReg,
          capacity_kg: parsedCapacity,
          is_available: form.isAvailable,
        } as Parameters<typeof authApi.updateProfile>[0]);
        applyAccount(updated);
      }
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
            "Keep your route area, vehicle details, and availability up to date for deliveries.",
          )}
        </p>
      </div>

      <dl className="grid gap-4 sm:grid-cols-3">
        <ReadOnly
          label={t("Phone number")}
          value={t(formatBangladeshPhone(user.phone))}
        />
        <ReadOnly label={t("Account type")} value={t("Driver")} />
        <ReadOnly
          label={t("Member since")}
          value={t(formatDate(user.created_at))}
        />
      </dl>

      <fieldset className="grid gap-4 border-t pt-4 sm:grid-cols-2">
        <legend className="text-sm font-semibold">
          {t("Personal details & service area")}
        </legend>

        <label className="block text-xs font-medium">
          {t("Full name")}
          <input
            required
            autoComplete="name"
            maxLength={120}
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

        <CurrentAddressSection
          address={address}
          initialUpazilaId={initialUpazilaId}
          initialUnionId={initialUnionId}
          upazilaId={form.upazilaId}
          unionId={form.unionId}
          disabled={saving}
          onChange={({ upazilaId: u, unionId: un }) => {
            setForm((f) => ({ ...f, upazilaId: u, unionId: un }));
            setSaved(false);
          }}
        />

        <div className="flex items-end sm:col-span-2">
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
        <legend className="text-sm font-semibold">
          {t("Vehicle & availability")}
        </legend>

        <label className="block text-xs font-medium">
          {t("Driving licence number")}
          <input
            maxLength={40}
            value={form.licenseNo}
            onChange={(e) => set("licenseNo", e.target.value)}
            className={`${field} mt-1`}
          />
        </label>

        <label className="block text-xs font-medium">
          {t("Vehicle type")}
          <select
            value={form.vehicleType}
            onChange={(e) =>
              set("vehicleType", e.target.value as VehicleType | "")
            }
            className={`${field} mt-1`}
          >
            <option value="">{t("নির্বাচন করুন")}</option>
            {VEHICLE_OPTIONS.map((type) => (
              <option key={type.value} value={type.value}>
                {t(type.label)}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs font-medium">
          {t("Vehicle registration number")}
          <input
            maxLength={30}
            value={form.vehicleRegNo}
            onChange={(e) => set("vehicleRegNo", e.target.value)}
            className={`${field} mt-1`}
          />
        </label>

        <label className="block text-xs font-medium">
          {t("Capacity (kg)")}
          <input
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            value={form.capacityKg}
            onChange={(e) => set("capacityKg", e.target.value)}
            className={`${field} mt-1`}
          />
        </label>

        <div className="flex items-end sm:col-span-2">
          <label className="flex w-full cursor-pointer items-center gap-2.5 rounded-md border bg-background px-3 py-2 text-xs font-medium">
            <input
              type="checkbox"
              checked={form.isAvailable}
              onChange={(e) => set("isAvailable", e.target.checked)}
              className="size-4 rounded border-input accent-primary"
            />
            <span>{t("Available for new delivery trips")}</span>
          </label>
        </div>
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

/** /account — account and profile settings for farmers, buyers, and drivers. */
export function AccountSettingsPage() {
  const { t } = useLanguage();
  const { state } = useAuth();
  if (state.status !== "authenticated") return null;

  const role = state.user.role;
  const backPath =
    role === "farmer"
      ? "/farmer-dashboard"
      : role === "driver"
        ? "/driver-dashboard"
        : "/";
  const backLabel =
    role === "farmer"
      ? "Back to dashboard"
      : role === "driver"
        ? "Back to driver dashboard"
        : "Back to marketplace";

  const farmerProfile =
    role === "farmer" && state.profile && "land_size_decimal" in state.profile
      ? (state.profile as FarmerProfile)
      : null;

  const buyerProfile =
    role === "buyer" && state.profile && "business_name" in state.profile
      ? (state.profile as BuyerProfile)
      : null;

  const driverProfile =
    role === "driver" && state.profile && "license_no" in state.profile
      ? (state.profile as DriverProfile)
      : null;

  const address = (state as { address?: UserAddress | null }).address ?? null;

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
          <Star
            className="size-5 shrink-0 fill-amber-500 text-amber-500"
            aria-hidden
          />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">{t("My reputation")}</span>
            <span className="block text-xs text-muted-foreground">
              {t(
                "Your rating, community badges and the reviews you received and wrote.",
              )}
            </span>
          </span>
          <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
        </Link>

        {role === "farmer" ? (
          <FarmerSettingsForm
            key={state.user.user_id}
            user={state.user as AccountUser}
            profile={farmerProfile}
            address={address}
          />
        ) : role === "driver" ? (
          <DriverSettingsForm
            key={state.user.user_id}
            user={state.user as AccountUser}
            profile={driverProfile}
            address={address}
          />
        ) : (
          <BuyerSettingsForm
            key={state.user.user_id}
            user={state.user as AccountUser}
            profile={buyerProfile}
            address={address}
          />
        )}
      </main>
    </BuyerShell>
  );
}