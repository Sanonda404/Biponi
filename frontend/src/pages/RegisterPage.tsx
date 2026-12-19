import { useState, type FormEvent } from "react";
import { BadgeCheck, Building2, Loader2, LogOut, UserPlus } from "lucide-react";
import { Button } from "../components/ui/button";
import { useLanguage } from "../components/language-context";
import { AuthFrame } from "../components/shell/AuthFrame";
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
import { capacityError } from "../lib/account";
import { formatBangladeshPhone } from "../lib/phone";
import { farmerHelpApi } from "../api/farmerHelpApi";
import { RegistrationLocationFields } from "../components/registration/RegistrationLocationFields";
import {
  EMPTY_HIERARCHY,
  EMPTY_REGISTRATION_LOCATION,
  registrationLocationError,
  type GeographyHierarchy,
  type RegistrationLocation,
} from "../lib/registration-location";

const ROLE_DESCRIPTIONS: Record<MarketRole, string> = {
  farmer: "Sell your harvest directly to buyers",
  buyer: "Buy fresh produce straight from farms",
  driver: "Deliver harvests and earn fares",
};

// A registered farm is a farmer account (same listings, orders and district-agent
// verification). Biponi's database has no farm columns, so the farm's details go to the
// district agent as a help message right after sign-up; the agent checks them before verifying.
type Choice = MarketRole | "farm";
const CHOICES: readonly Choice[] = ["farmer", "farm", "buyer", "driver"];
const FARM_CARD = {
  label: "Farm",
  description: "A registered agricultural business: poultry, dairy, fish, livestock or crops",
};
// Bangladeshi farms are registered with different offices, so the type is chosen, not assumed.
const FARM_REGISTRATIONS = [
  "DLS farm registration (poultry, dairy, livestock)",
  "DoF registration (hatchery or fish farm)",
  "Trade licence",
  "Cooperative registration",
  "Company registration (RJSC)",
  "Other",
] as const;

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
const optionalNumber = (value: string) =>
  value.trim() === "" ? null : Number(value);

export function RegisterPage() {
  const { t, language } = useLanguage();
  const { state, applyAccount, retry, logout } = useAuth();
  const phone = state.status === "needs_registration" ? state.phone : "";

  const [fullName, setFullName] = useState("");
  const [preferredLanguage, setPreferredLanguage] =
    useState<PreferredLanguage>(language);
  const [role, setRole] = useState<MarketRole | null>(null);
  const [isFarm, setIsFarm] = useState(false);
  const [farm, setFarm] = useState({ name: "", registration: "", number: "", office: "", contact: "" });

  // Database ids only (see RegistrationLocationFields); the lists are kept to check them.
  const [location, setLocation] = useState<RegistrationLocation>(EMPTY_REGISTRATION_LOCATION);
  const [geoLists, setGeoLists] = useState<GeographyHierarchy>(EMPTY_HIERARCHY);

  const [farmer, setFarmer] = useState({
    land: "",
    crops: "",
    informalCredit: false,
  });
  const [buyer, setBuyer] = useState({
    businessName: "",
    buyerType: "" as BuyerType | "",
    license: "",
    address: "",
  });
  const [driver, setDriver] = useState({
    license: "",
    vehicleType: "" as VehicleType | "",
    registration: "",
    capacity: "",
  });

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  function buildRequest(): RegisterRequest | string {
    const name = fullName.trim();
    if (name.length < 2) return "Enter your full name.";
    if (!role) return "Choose whether you are a farmer, buyer or driver.";

    const locationProblem = registrationLocationError(location, geoLists);
    if (locationProblem) return locationProblem;

    const base = {
      full_name: name,
      preferred_language: preferredLanguage,
      has_smartphone: true,
      upazila_id: location.upazila_id as number, // checked by registrationLocationError
      union_id: location.union_id,
    };

    if (role === "farmer") {
      const land = optionalNumber(farmer.land);
      if (land !== null && (!Number.isFinite(land) || land < 0))
        return "Enter a valid land size.";
      const crops = farmer.crops
        .split(/[,،]/)
        .map((c) => c.trim())
        .filter(Boolean)
        .slice(0, 20);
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
    if (isFarm) {
      if (farm.name.trim().length < 2) return setError("Enter the farm or business name.");
      if (!farm.registration) return setError("Choose how the farm is registered.");
      if (!farm.number.trim()) return setError("Enter the registration number.");
    }
    setSubmitting(true);
    setError("");
    try {
      const account = await authApi.register(request);
      if (isFarm) {
        // Not fatal: the farmer can send the details again from Help.
        await farmerHelpApi
          .sendMessage({
            subject: `Farm registration: ${farm.name.trim()}`.slice(0, 200),
            message_text: [
              "New registered farm - please check these details before verifying the account.",
              `Farm / business name: ${farm.name.trim()}`,
              `Registration type: ${farm.registration}`,
              `Registration number: ${farm.number.trim()}`,
              farm.office.trim() && `Issuing office: ${farm.office.trim()}`,
              farm.contact.trim() && `Farm contact: ${farm.contact.trim()}`,
              `Representative: ${fullName.trim()} (${phone})`,
            ]
              .filter(Boolean)
              .join("\n")
              .slice(0, 4000),
          })
          .catch(() => undefined);
      }
      applyAccount(account);
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.kind === "conflict" &&
        err.message === ALREADY_REGISTERED
      ) {
        retry();
        return;
      }
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong. Please try again.",
      );
      setSubmitting(false);
    }
  }

  return (
    <AuthFrame width="wide">
        <form
          onSubmit={submit}
          className="space-y-6 sm:rounded-2xl sm:border sm:bg-card sm:p-8 sm:shadow-soft"
          noValidate
        >
          <div>
            <h1 className="font-display text-3xl font-semibold tracking-tight">
              {t("Complete your registration")}
            </h1>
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
            <legend className="mb-2 text-sm font-semibold">
              {t("I am a")}
            </legend>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {CHOICES.map((value) => {
                const farmCard = value === "farm";
                const info = farmCard ? { ...FARM_CARD, icon: Building2 } : roleInfo[value];
                const Icon = info.icon;
                const active = farmCard ? role === "farmer" && isFarm : role === value && !(value === "farmer" && isFarm);
                return (
                  <label
                    key={value}
                    className={`flex cursor-pointer flex-col gap-1.5 rounded-lg border p-4 text-sm transition-colors focus-within:ring-2 focus-within:ring-ring ${
                      active
                        ? "border-primary bg-secondary/60"
                        : "hover:bg-muted"
                    }`}
                  >
                    <input
                      type="radio"
                      name="role"
                      value={value}
                      checked={active}
                      onChange={() => {
                        setRole(farmCard ? "farmer" : value);
                        setIsFarm(farmCard);
                        setError("");
                      }}
                      className="sr-only"
                    />
                    <Icon
                      className={`size-6 ${
                        active ? "text-primary" : "text-muted-foreground"
                      }`}
                    />
                    <span className="font-semibold">{t(info.label)}</span>
                    <span className="text-xs text-muted-foreground">
                      {t(farmCard ? FARM_CARD.description : ROLE_DESCRIPTIONS[value])}
                    </span>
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
                onChange={(e) =>
                  setPreferredLanguage(e.target.value === "en" ? "en" : "bn")
                }
                className={`${field} mt-1`}
              >
                <option value="bn">বাংলা</option>
                <option value="en">English</option>
              </select>
            </label>
          </div>

          <RegistrationLocationFields
            value={location}
            onChange={(next) => {
              setLocation(next);
              setError("");
            }}
            onLists={setGeoLists}
            disabled={submitting}
          />

          {role === "farmer" && isFarm && (
            <fieldset className="grid gap-3 border-t pt-4 sm:grid-cols-2">
              <legend className="text-sm font-semibold">{t("Registered farm")}</legend>
              <p className="text-xs text-muted-foreground sm:col-span-2">
                {t("Your district agent checks these details before your account is verified. Your full name above is the farm's representative.")}
              </p>
              <label className="block text-xs font-medium sm:col-span-2">
                {t("Farm or business name")} *
                <input
                  required
                  maxLength={150}
                  value={farm.name}
                  onChange={(e) => setFarm((f) => ({ ...f, name: e.target.value }))}
                  className={`${field} mt-1`}
                />
              </label>
              <label className="block text-xs font-medium">
                {t("Registration type")} *
                <select
                  required
                  value={farm.registration}
                  onChange={(e) => setFarm((f) => ({ ...f, registration: e.target.value }))}
                  className={`${field} mt-1`}
                >
                  <option value="">{t("Choose")}</option>
                  {FARM_REGISTRATIONS.map((kind) => (
                    <option key={kind} value={kind}>
                      {t(kind)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs font-medium">
                {t("Registration number")} *
                <input
                  required
                  maxLength={80}
                  value={farm.number}
                  onChange={(e) => setFarm((f) => ({ ...f, number: e.target.value }))}
                  className={`${field} mt-1`}
                />
              </label>
              <label className="block text-xs font-medium">
                {t("Issuing office (optional)")}
                <input
                  maxLength={150}
                  value={farm.office}
                  onChange={(e) => setFarm((f) => ({ ...f, office: e.target.value }))}
                  className={`${field} mt-1`}
                />
              </label>
              <label className="block text-xs font-medium">
                {t("Farm phone or email (optional)")}
                <input
                  maxLength={120}
                  value={farm.contact}
                  onChange={(e) => setFarm((f) => ({ ...f, contact: e.target.value }))}
                  className={`${field} mt-1`}
                />
              </label>
            </fieldset>
          )}

          {role === "farmer" && (
            <fieldset className="grid gap-3 border-t pt-4 sm:grid-cols-2">
              <legend className="text-sm font-semibold">
                {t("Farming details (optional)")}
              </legend>
              <label className="block text-xs font-medium">
                {t("Land size (decimal)")}
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={farmer.land}
                  onChange={(e) =>
                    setFarmer((f) => ({ ...f, land: e.target.value }))
                  }
                  className={`${field} mt-1`}
                />
              </label>
              <label className="block text-xs font-medium">
                {t("Main crops")}
                <input
                  value={farmer.crops}
                  onChange={(e) =>
                    setFarmer((f) => ({ ...f, crops: e.target.value }))
                  }
                  placeholder={t("Separate crops with commas")}
                  className={`${field} mt-1`}
                />
              </label>
              <label className="flex items-start gap-2 text-sm sm:col-span-2">
                <input
                  type="checkbox"
                  className="mt-1 accent-primary"
                  checked={farmer.informalCredit}
                  onChange={(e) =>
                    setFarmer((f) => ({
                      ...f,
                      informalCredit: e.target.checked,
                    }))
                  }
                />
                {t("I use informal credit (dadon / mohajon)")}
              </label>
            </fieldset>
          )}

          {role === "buyer" && (
            <fieldset className="grid gap-3 border-t pt-4 sm:grid-cols-2">
              <legend className="text-sm font-semibold">
                {t("Business details")}
              </legend>
              <label className="block text-xs font-medium">
                {t("Business name")}
                <input
                  maxLength={150}
                  value={buyer.businessName}
                  onChange={(e) =>
                    setBuyer((b) => ({ ...b, businessName: e.target.value }))
                  }
                  className={`${field} mt-1`}
                />
              </label>
              <label className="block text-xs font-medium">
                {t("Buyer type")}
                <select
                  value={buyer.buyerType}
                  onChange={(e) =>
                    setBuyer((b) => ({
                      ...b,
                      buyerType: e.target.value as BuyerType | "",
                    }))
                  }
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
                  onChange={(e) =>
                    setBuyer((b) => ({ ...b, license: e.target.value }))
                  }
                  className={`${field} mt-1`}
                />
              </label>
              <label className="block text-xs font-medium sm:col-span-2">
                {t("Delivery address")}
                <textarea
                  rows={2}
                  maxLength={500}
                  value={buyer.address}
                  onChange={(e) =>
                    setBuyer((b) => ({ ...b, address: e.target.value }))
                  }
                  className={`${field} mt-1`}
                />
              </label>
            </fieldset>
          )}

          {role === "driver" && (
            <fieldset className="grid gap-3 border-t pt-4 sm:grid-cols-2">
              <legend className="text-sm font-semibold">
                {t("Vehicle details")}
              </legend>
              <label className="block text-xs font-medium">
                {t("Driving licence number")}
                <input
                  maxLength={40}
                  value={driver.license}
                  onChange={(e) =>
                    setDriver((d) => ({ ...d, license: e.target.value }))
                  }
                  className={`${field} mt-1`}
                />
              </label>
              <label className="block text-xs font-medium">
                {t("Vehicle type")}
                <select
                  value={driver.vehicleType}
                  onChange={(e) =>
                    setDriver((d) => ({
                      ...d,
                      vehicleType: e.target.value as VehicleType | "",
                    }))
                  }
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
                  onChange={(e) =>
                    setDriver((d) => ({ ...d, registration: e.target.value }))
                  }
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
                  onChange={(e) =>
                    setDriver((d) => ({ ...d, capacity: e.target.value }))
                  }
                  className={`${field} mt-1`}
                />
              </label>
            </fieldset>
          )}

          {error && (
            <p
              role="alert"
              className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {t(error)}
            </p>
          )}

          <div className="flex flex-col-reverse gap-3 border-t pt-5 sm:flex-row sm:items-center sm:justify-between">
            <Button
              type="button"
              variant="ghost"
              onClick={() => void logout()}
              disabled={submitting}
            >
              <LogOut />
              {t("Use a different number")}
            </Button>
            <Button type="submit" size="lg" disabled={submitting}>
              {submitting ? (
                <Loader2 className="animate-spin" />
              ) : (
                <UserPlus />
              )}
              {t(submitting ? "Creating account…" : "Create account")}
            </Button>
          </div>
        </form>
    </AuthFrame>
  );
}
