import { useState, type FormEvent } from "react";
import { BadgeCheck, Loader2, LogOut, Sprout, UserPlus } from "lucide-react";
import geography from "../data/bangladesh-map.json";
import { Button } from "../components/ui/button";
import { LanguageSelect, useLanguage } from "../components/language-context";
import { field } from "../components/market-ui";
import { roleInfo } from "../components/marketplace/constants";
import { useAuth } from "../hooks/use-auth";
import {
  ApiError,
  authApi,
  type BuyerType,
  type MarketRole,
  type PreferredLanguage,
  type RegisterRequest,
  type VehicleType,
} from "../lib/api";
import { MARKET_ROLES, capacityError } from "../lib/account";
import { formatBangladeshPhone } from "../lib/phone";

const ROLE_DESCRIPTIONS: Record<MarketRole, string> = {
  farmer: "Sell your harvest directly to buyers",
  buyer: "Buy fresh produce straight from farms",
  driver: "Deliver harvests and earn fares",
};

const BUYER_TYPES: { value: BuyerType; label: string }[] = [
  { value: "retailer", label: "Retailer" },
  { value: "restaurant", label: "Restaurant" },
  { value: "chain", label: "Chain store" },
  { value: "wholesaler", label: "Wholesaler" },
  { value: "other", label: "Other" },
];

const VEHICLE_TYPES: { value: VehicleType; label: string }[] = [
  { value: "pickup", label: "Pickup" },
  { value: "mini_truck", label: "Mini truck" },
  { value: "truck", label: "Truck" },
  { value: "van", label: "Van" },
];

const ALREADY_REGISTERED = "This account is already registered.";

const text = (value: string) => value.trim() || null;
const optionalNumber = (value: string) => (value.trim() === "" ? null : Number(value));

export function RegisterPage() {
  const { t, language } = useLanguage();
  const { state, applyAccount, retry, logout } = useAuth();
  const phone = state.status === "needs_registration" ? state.phone : "";

  const [fullName, setFullName] = useState("");
  const [preferredLanguage, setPreferredLanguage] = useState<PreferredLanguage>(language);
  const [role, setRole] = useState<MarketRole | null>(null);
  const [districtId, setDistrictId] = useState("");
  const [upazilaId, setUpazilaId] = useState("");
  const [unionId, setUnionId] = useState("");

  const [farmer, setFarmer] = useState({ land: "", crops: "", informalCredit: false });
  const [buyer, setBuyer] = useState({ businessName: "", buyerType: "" as BuyerType | "", license: "", address: "" });
  const [driver, setDriver] = useState({ license: "", vehicleType: "" as VehicleType | "", registration: "", capacity: "" });

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const upazilas = geography.upazilas.filter((u) => u.district === districtId);
  const upazila = upazilas.find((u) => u.id === upazilaId);
  const unions = upazila ? geography.unions.filter((u) => u.upazila === upazila.code) : [];

  function buildRequest(): RegisterRequest | string {
    const name = fullName.trim();
    if (name.length < 2) return "Enter your full name.";
    if (!role) return "Choose whether you are a farmer, buyer or driver.";
    const base = {
      full_name: name,
      preferred_language: preferredLanguage,
      has_smartphone: true,
      union_id: unionId ? Number(unionId) : null,
    };

    if (role === "farmer") {
      const land = optionalNumber(farmer.land);
      if (land !== null && (!Number.isFinite(land) || land < 0)) return "Enter a valid land size.";
      const crops = farmer.crops.split(/[,،]/).map((c) => c.trim()).filter(Boolean).slice(0, 20);
      return {
        ...base,
        role,
        profile: {
          land_size_decimal: land,
          main_crops: crops.length ? crops : null,
          uses_informal_credit: farmer.informalCredit,
        },
      };
    }
    if (role === "buyer") {
      return {
        ...base,
        role,
        profile: {
          business_name: text(buyer.businessName),
          buyer_type: buyer.buyerType || null,
          trade_license_no: text(buyer.license),
          delivery_address: text(buyer.address),
        },
      };
    }
    const invalidCapacity = capacityError(driver.capacity);
    if (invalidCapacity) return invalidCapacity;
    const capacity = optionalNumber(driver.capacity);
    return {
      ...base,
      role,
      profile: {
        license_no: text(driver.license),
        vehicle_type: driver.vehicleType || null,
        vehicle_reg_no: text(driver.registration),
        capacity_kg: capacity,
      },
    };
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    const request = buildRequest();
    if (typeof request === "string") {
      setError(request);
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      // The route guard moves to the marketplace once the account is stored.
      applyAccount(await authApi.register(request));
    } catch (err) {
      if (err instanceof ApiError && err.kind === "conflict" && err.message === ALREADY_REGISTERED) {
        retry(); // registered in another tab: load that account instead
        return;
      }
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-secondary/40">
      <header className="mx-auto flex w-full max-w-7xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <span className="flex items-center gap-2.5 text-primary">
          <span className="flex size-10 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Sprout className="size-6" />
          </span>
          <span className="font-display text-3xl font-bold">{t("Biponi")}</span>
        </span>
        <LanguageSelect />
      </header>

      <main className="mx-auto max-w-2xl px-4 pb-16 pt-2">
        <form onSubmit={submit} className="space-y-6 rounded-lg border bg-card p-6 shadow-sm sm:p-8" noValidate>
          <div>
            <h1 className="font-display text-3xl font-bold">{t("Complete your registration")}</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              {t("Tell us who you are to start using Biponi.")}
            </p>
            <p className="mt-3 inline-flex items-center gap-2 rounded bg-secondary px-2.5 py-1 text-sm text-secondary-foreground">
              <BadgeCheck className="size-4" />
              {t("Verified number")}
              <strong>{t(formatBangladeshPhone(phone))}</strong>
            </p>
          </div>

          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-semibold">{t("I am a")}</legend>
            <div className="grid gap-3 sm:grid-cols-3">
              {MARKET_ROLES.map((value) => {
                const info = roleInfo[value];
                const Icon = info.icon;
                const active = role === value;
                return (
                  <label
                    key={value}
                    className={`flex cursor-pointer flex-col gap-1.5 rounded-lg border p-4 text-sm transition-colors focus-within:ring-2 focus-within:ring-ring ${active ? "border-primary bg-secondary/60" : "hover:bg-muted"}`}
                  >
                    <input
                      type="radio"
                      name="role"
                      value={value}
                      checked={active}
                      onChange={() => {
                        setRole(value);
                        setError("");
                      }}
                      className="sr-only"
                    />
                    <Icon className={`size-6 ${active ? "text-primary" : "text-muted-foreground"}`} />
                    <span className="font-semibold">{t(info.label)}</span>
                    <span className="text-xs text-muted-foreground">{t(ROLE_DESCRIPTIONS[value])}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-xs font-medium sm:col-span-2">
              {t("Full name")}
              <input
                required
                autoComplete="name"
                maxLength={120}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className={`${field} mt-1`}
              />
            </label>
            <label className="block text-xs font-medium">
              {t("Preferred language")}
              <select
                value={preferredLanguage}
                onChange={(e) => setPreferredLanguage(e.target.value === "en" ? "en" : "bn")}
                className={`${field} mt-1`}
              >
                <option value="bn">বাংলা</option>
                <option value="en">English</option>
              </select>
            </label>
          </div>

          <fieldset className="space-y-3 border-t pt-4">
            <legend className="text-sm font-semibold">{t("Location (optional)")}</legend>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block text-xs font-medium">
                {t("District")}
                <select
                  value={districtId}
                  onChange={(e) => {
                    setDistrictId(e.target.value);
                    setUpazilaId("");
                    setUnionId("");
                  }}
                  className={`${field} mt-1`}
                >
                  <option value="">{t("নির্বাচন করুন")}</option>
                  {[...geography.districts]
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        {t(d.name)}
                      </option>
                    ))}
                </select>
              </label>
              <label className="block text-xs font-medium">
                {t("Upazila")}
                <select
                  disabled={!districtId}
                  value={upazilaId}
                  onChange={(e) => {
                    setUpazilaId(e.target.value);
                    setUnionId("");
                  }}
                  className={`${field} mt-1`}
                >
                  <option value="">{t("নির্বাচন করুন")}</option>
                  {upazilas.map((u) => (
                    <option key={u.id} value={u.id}>
                      {t(u.name)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs font-medium">
                {t("Union")}
                <select
                  disabled={!upazila}
                  value={unionId}
                  onChange={(e) => setUnionId(e.target.value)}
                  className={`${field} mt-1`}
                >
                  <option value="">{t("নির্বাচন করুন")}</option>
                  {unions.map((u) => (
                    <option key={u.id} value={u.id}>
                      {t(u.bn)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </fieldset>

          {role === "farmer" && (
            <fieldset className="grid gap-3 border-t pt-4 sm:grid-cols-2">
              <legend className="text-sm font-semibold">{t("Farm details")}</legend>
              <label className="block text-xs font-medium">
                {t("Land size (decimal)")}
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={farmer.land}
                  onChange={(e) => setFarmer((f) => ({ ...f, land: e.target.value }))}
                  className={`${field} mt-1`}
                />
              </label>
              <label className="block text-xs font-medium">
                {t("Main crops")}
                <input
                  value={farmer.crops}
                  onChange={(e) => setFarmer((f) => ({ ...f, crops: e.target.value }))}
                  placeholder={t("Separate crops with commas")}
                  className={`${field} mt-1`}
                />
              </label>
              <label className="flex items-start gap-2 text-sm sm:col-span-2">
                <input
                  type="checkbox"
                  className="mt-1 accent-primary"
                  checked={farmer.informalCredit}
                  onChange={(e) => setFarmer((f) => ({ ...f, informalCredit: e.target.checked }))}
                />
                {t("I use informal credit (dadon / mohajon)")}
              </label>
            </fieldset>
          )}

          {role === "buyer" && (
            <fieldset className="grid gap-3 border-t pt-4 sm:grid-cols-2">
              <legend className="text-sm font-semibold">{t("Business details")}</legend>
              <label className="block text-xs font-medium">
                {t("Business name")}
                <input
                  maxLength={150}
                  value={buyer.businessName}
                  onChange={(e) => setBuyer((b) => ({ ...b, businessName: e.target.value }))}
                  className={`${field} mt-1`}
                />
              </label>
              <label className="block text-xs font-medium">
                {t("Buyer type")}
                <select
                  value={buyer.buyerType}
                  onChange={(e) => setBuyer((b) => ({ ...b, buyerType: e.target.value as BuyerType | "" }))}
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
                  maxLength={50}
                  value={buyer.license}
                  onChange={(e) => setBuyer((b) => ({ ...b, license: e.target.value }))}
                  className={`${field} mt-1`}
                />
              </label>
              <label className="block text-xs font-medium sm:col-span-2">
                {t("Delivery address")}
                <textarea
                  rows={2}
                  maxLength={500}
                  value={buyer.address}
                  onChange={(e) => setBuyer((b) => ({ ...b, address: e.target.value }))}
                  className={`${field} mt-1`}
                />
              </label>
            </fieldset>
          )}

          {role === "driver" && (
            <fieldset className="grid gap-3 border-t pt-4 sm:grid-cols-2">
              <legend className="text-sm font-semibold">{t("Vehicle details")}</legend>
              <label className="block text-xs font-medium">
                {t("Driving licence number")}
                <input
                  maxLength={40}
                  value={driver.license}
                  onChange={(e) => setDriver((d) => ({ ...d, license: e.target.value }))}
                  className={`${field} mt-1`}
                />
              </label>
              <label className="block text-xs font-medium">
                {t("Vehicle type")}
                <select
                  value={driver.vehicleType}
                  onChange={(e) => setDriver((d) => ({ ...d, vehicleType: e.target.value as VehicleType | "" }))}
                  className={`${field} mt-1`}
                >
                  <option value="">{t("নির্বাচন করুন")}</option>
                  {VEHICLE_TYPES.map((type) => (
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
                  value={driver.registration}
                  onChange={(e) => setDriver((d) => ({ ...d, registration: e.target.value }))}
                  className={`${field} mt-1`}
                />
              </label>
              <label className="block text-xs font-medium">
                {t("Capacity (kg)")}
                <input
                  type="number"
                  min="0"
                  step="1"
                  inputMode="numeric"
                  value={driver.capacity}
                  onChange={(e) => setDriver((d) => ({ ...d, capacity: e.target.value }))}
                  className={`${field} mt-1`}
                />
              </label>
            </fieldset>
          )}

          {error && (
            <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {t(error)}
            </p>
          )}

          <div className="flex flex-col-reverse gap-3 border-t pt-5 sm:flex-row sm:items-center sm:justify-between">
            <Button type="button" variant="ghost" onClick={() => void logout()} disabled={submitting}>
              <LogOut />
              {t("Use a different number")}
            </Button>
            <Button type="submit" size="lg" disabled={submitting}>
              {submitting ? <Loader2 className="animate-spin" /> : <UserPlus />}
              {t(submitting ? "Creating account…" : "Create account")}
            </Button>
          </div>
        </form>
      </main>
    </div>
  );
}
