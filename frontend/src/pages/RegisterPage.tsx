import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  CheckCircle2,
  Loader2,
  LogOut,
  ShieldCheck,
  Sprout,
  UserPlus,
  Warehouse,
} from "lucide-react";
import { Button } from "../components/ui/button";
import { useLanguage } from "../components/language-context";
import { AuthFrame } from "../components/shell/AuthFrame";
import { field } from "../components/market-ui";
import { roleInfo } from "../components/marketplace/constants";
import { useAuth } from "../hooks/use-auth";
import {
  ApiError,
  authApi,
  type AuthUserResponse,
  type BuyerType,
  type MarketRole,
  type PreferredLanguage,
  type RegisterRequest,
  type VehicleType,
} from "../lib/api";
import { MARKET_ROLES, capacityError } from "../lib/account";
import { formatBangladeshPhone } from "../lib/phone";
import { cn } from "../lib/utils";
import { RegistrationLocationFields } from "../components/registration/RegistrationLocationFields";
import { FarmDetailsFields } from "../components/registration/FarmDetailsFields";
import { RegistrationRowsEditor } from "../components/registration/RegistrationRowsEditor";
import { DocumentPicker, type QueuedDocument } from "../components/registration/DocumentPicker";
import { NeedTag, StepProgress } from "../components/registration/StepProgress";
import {
  EMPTY_HIERARCHY,
  EMPTY_REGISTRATION_LOCATION,
  registrationLocationError,
  type GeographyHierarchy,
  type RegistrationLocation,
} from "../lib/registration-location";
import {
  DOCUMENT_KINDS,
  EMPTY_FARM,
  FARM_STEPS,
  FARM_TYPE_LABELS,
  MAX_DOCUMENTS,
  REGISTRATIONS,
  cleanRegistrations,
  emptyRegistration,
  farmError,
  farmPayload,
  suggestedRegistrations,
  type FarmDraft,
  type RegistrationDraft,
  type SellerPayload,
  type SellerType,
} from "../lib/seller-verification";
import { verificationApi } from "../lib/verification-api";

const ROLE_CARDS: Record<MarketRole, { title: string; description: string }> = {
  farmer: {
    title: "Farmer / Farm",
    description: "Sell crops, fish, meat or eggs, as an individual farmer or a registered farm.",
  },
  buyer: { title: "Buyer", description: "Buy fresh produce straight from farmers and farms." },
  driver: { title: "Driver", description: "Deliver orders between farms and buyers and earn fares." },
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
const productList = (value: string) =>
  value
    .split(/[,،]/)
    .map((c) => c.trim())
    .filter(Boolean)
    .slice(0, 20);

/** The farm steps after "Account type" (index into FARM_STEPS). */
const FARM_INFO = 1;
const FARM_REGISTRATIONS = 2;
const FARM_DOCUMENTS = 3;
const FARM_REVIEW = 4;

/**
 * Sign-up after the phone number is confirmed.
 *
 *   1. Who are you: Farmer / Farm, Buyer or Driver.
 *   2. Farmers choose: individual farmer (one short form, no registration numbers needed) or
 *      registered farm (five steps: account type, farm, registrations, documents, review).
 *
 * Both kinds of farmer join straight away and sell like before; their district agent then
 * reviews them for the "Verified Farmer" / "Verified Farm" badge. Farm documents are sent
 * right after the account is created, before the app opens.
 */
export function RegisterPage() {
  const { t, language } = useLanguage();
  const { state, applyAccount, retry, logout } = useAuth();
  const phone = state.status === "needs_registration" ? state.phone : "";

  const [role, setRole] = useState<MarketRole | null>(null);
  const [sellerType, setSellerType] = useState<SellerType | null>(null);
  const [farmStep, setFarmStep] = useState(FARM_INFO);

  const [fullName, setFullName] = useState("");
  const [preferredLanguage, setPreferredLanguage] = useState<PreferredLanguage>(language);
  // Database ids only (see RegistrationLocationFields); the lists are kept to check them.
  const [location, setLocation] = useState<RegistrationLocation>(EMPTY_REGISTRATION_LOCATION);
  const [geoLists, setGeoLists] = useState<GeographyHierarchy>(EMPTY_HIERARCHY);

  const [farmer, setFarmer] = useState({ land: "", products: "", informalCredit: false, farmerCard: "", notes: "" });
  const [farm, setFarm] = useState<FarmDraft>(EMPTY_FARM);
  const [registrations, setRegistrations] = useState<RegistrationDraft[]>([]);
  const [registrationsTouched, setRegistrationsTouched] = useState(false);
  const [documents, setDocuments] = useState<QueuedDocument[]>([]);

  const [buyer, setBuyer] = useState({ businessName: "", buyerType: "" as BuyerType | "", license: "", address: "" });
  const [driver, setDriver] = useState({ license: "", vehicleType: "" as VehicleType | "", registration: "", capacity: "" });

  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  // Account created but some documents could not be sent: say which, then continue.
  const [unsent, setUnsent] = useState<{ account: AuthUserResponse; files: string[] } | null>(null);

  // Each screen starts at its heading, for keyboard and screen-reader users.
  const heading = useRef<HTMLHeadingElement>(null);
  const screen = `${role}-${sellerType}-${farmStep}-${unsent ? 1 : 0}`;
  const firstScreen = useRef(screen);
  useEffect(() => {
    if (screen === firstScreen.current) return;
    heading.current?.focus();
    window.scrollTo?.({ top: 0 });
  }, [screen]);

  const isFarm = role === "farmer" && sellerType === "farm";

  function chooseRole(next: MarketRole) {
    setRole(next);
    setSellerType(null);
    setFarmStep(FARM_INFO);
    setError("");
  }

  function back() {
    setError("");
    if (isFarm && farmStep > FARM_INFO) setFarmStep((s) => s - 1);
    else if (role === "farmer" && sellerType) setSellerType(null);
    else setRole(null);
  }

  /** The first problem with the name, language and location (all paths), or null. */
  function basicsError(): string | null {
    if (fullName.trim().length < 2) return isFarm ? "Enter the representative's full name." : "Enter your full name.";
    return registrationLocationError(location, geoLists);
  }

  /** The first problem on the farm step on screen, or null. */
  function farmStepError(step: number): string | null {
    if (step === FARM_INFO) return basicsError() ?? farmError(farm) ?? landError();
    if (step === FARM_REGISTRATIONS) return cleanRegistrations(registrations, "farm", farm.farm_type).error;
    return null;
  }

  function landError(): string | null {
    const land = optionalNumber(farmer.land);
    return land !== null && (!Number.isFinite(land) || land < 0) ? "Enter a valid land size." : null;
  }

  function nextFarmStep() {
    const problem = farmStepError(farmStep);
    if (problem) {
      setError(problem);
      return;
    }
    setError("");
    if (farmStep === FARM_INFO && !registrationsTouched) {
      // Start with the registrations this type of farm usually has (all optional).
      setRegistrations(suggestedRegistrations(farm.farm_type).map(emptyRegistration));
    }
    setFarmStep((s) => s + 1);
  }

  function sellerRequest(): SellerPayload | string {
    if (sellerType === "farm") {
      const cleaned = cleanRegistrations(registrations, "farm", farm.farm_type);
      if (cleaned.error) return cleaned.error;
      return {
        seller_type: "farm",
        farm: farmPayload(farm),
        registrations: cleaned.registrations,
        farming_notes: text(farmer.notes),
      };
    }
    const card = farmer.farmerCard.trim();
    if (card.length > 60) return "A registration number can be at most 60 characters.";
    return {
      seller_type: "individual",
      farm: null,
      registrations: card
        ? [{ kind: "farmer_card", number: card, issuing_authority: REGISTRATIONS.farmer_card.authority, issued_on: null, expires_on: null }]
        : [],
      farming_notes: text(farmer.notes),
    };
  }

  function buildRequest(): RegisterRequest | string {
    if (!role) return "Choose whether you are a farmer, buyer or driver.";
    const problem = basicsError();
    if (problem) return problem;

    const base = {
      full_name: fullName.trim(),
      preferred_language: preferredLanguage,
      has_smartphone: true,
      upazila_id: location.upazila_id as number, // checked by registrationLocationError
      union_id: location.union_id,
    };

    if (role === "farmer") {
      if (!sellerType) return "Choose individual farmer or registered farm.";
      if (sellerType === "farm") {
        const farmProblem = farmError(farm);
        if (farmProblem) return farmProblem;
      }
      const invalidLand = landError();
      if (invalidLand) return invalidLand;
      const seller = sellerRequest();
      if (typeof seller === "string") return seller;
      const products = productList(farmer.products);
      return {
        ...base,
        role,
        profile: {
          land_size_decimal: optionalNumber(farmer.land),
          main_crops: products.length ? products : null,
          uses_informal_credit: farmer.informalCredit,
        },
        seller,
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
    return {
      ...base,
      role,
      profile: {
        license_no: text(driver.license),
        vehicle_type: driver.vehicleType || null,
        vehicle_reg_no: text(driver.registration),
        capacity_kg: optionalNumber(driver.capacity),
      },
    };
  }

  /** Send the farm's documents one by one; the names of any that failed. */
  async function sendDocuments(): Promise<string[]> {
    const failed: string[] = [];
    for (const [index, doc] of documents.entries()) {
      setProgress(`${t("Uploading documents")} ${t(`${index + 1} / ${documents.length}`)}`);
      try {
        await verificationApi.upload(doc.file, doc.kind, doc.label || null);
      } catch {
        failed.push(doc.file.name);
      }
    }
    setProgress("");
    return failed;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    if (isFarm && farmStep < FARM_REVIEW) {
      nextFarmStep();
      return;
    }
    const request = buildRequest();
    if (typeof request === "string") {
      setError(request);
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const account = await authApi.register(request);
      if (isFarm && documents.length > 0) {
        const failed = await sendDocuments();
        if (failed.length > 0) {
          setUnsent({ account, files: failed });
          setSubmitting(false);
          return;
        }
      }
      applyAccount(account);
    } catch (err) {
      if (err instanceof ApiError && err.kind === "conflict" && err.message === ALREADY_REGISTERED) {
        retry();
        return;
      }
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
      setProgress("");
      setSubmitting(false);
    }
  }

  // ------------------------------------------------------------------ screens
  if (unsent) {
    return (
      <AuthFrame width="wide">
        <div className="space-y-5 sm:rounded-2xl sm:border sm:bg-card sm:p-8 sm:shadow-soft">
          <h1 ref={heading} tabIndex={-1} className="font-display text-2xl font-semibold tracking-tight outline-none">
            {t("Your account is ready")}
          </h1>
          <p role="alert" className="rounded-md bg-amber-100 px-3 py-2 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">
            {t("Some documents could not be uploaded. You can add them from My verification.")}
          </p>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {unsent.files.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
          <Button size="lg" onClick={() => applyAccount(unsent.account)}>
            {t("Continue to Biponi")}
            <ArrowRight />
          </Button>
        </div>
      </AuthFrame>
    );
  }

  const title = !role
    ? "Join Biponi"
    : role === "farmer" && !sellerType
      ? "What kind of seller are you?"
      : isFarm
        ? "Register your farm"
        : role === "farmer"
          ? "Join as an individual farmer"
          : role === "buyer"
            ? "Join as a buyer"
            : "Join as a driver";

  const showForm = role !== null && (role !== "farmer" || sellerType !== null);
  const finalStep = !isFarm || farmStep === FARM_REVIEW;

  return (
    <AuthFrame width="wide">
      <form
        onSubmit={submit}
        className="space-y-6 sm:rounded-2xl sm:border sm:bg-card sm:p-8 sm:shadow-soft"
        noValidate
      >
        <div className="space-y-3">
          <h1 ref={heading} tabIndex={-1} className="font-display text-3xl font-semibold tracking-tight outline-none">
            {t(title)}
          </h1>
          {!role && <p className="text-sm text-muted-foreground">{t("Tell us who you are to start using Biponi.")}</p>}
          <p className="inline-flex items-center gap-2 rounded bg-secondary px-2.5 py-1 text-sm text-secondary-foreground">
            <BadgeCheck className="size-4" />
            {t("Verified number")}
            <strong>{t(formatBangladeshPhone(phone))}</strong>
          </p>
          {isFarm && <StepProgress steps={FARM_STEPS} current={farmStep} />}
        </div>

        {!role && <RoleCards onChoose={chooseRole} />}

        {role === "farmer" && !sellerType && (
          <SellerTypeCards
            onChoose={(next) => {
              setSellerType(next);
              setFarmStep(FARM_INFO);
              setError("");
            }}
          />
        )}

        {/* individual farmer, buyer and driver: one screen */}
        {showForm && !isFarm && (
          <>
            <BasicsSection
              nameLabel="Full name"
              fullName={fullName}
              setFullName={setFullName}
              preferredLanguage={preferredLanguage}
              setPreferredLanguage={setPreferredLanguage}
            />
            <RegistrationLocationFields
              value={location}
              onChange={(next) => {
                setLocation(next);
                setError("");
              }}
              onLists={setGeoLists}
              disabled={submitting}
            />
          </>
        )}

        {role === "farmer" && sellerType === "individual" && (
          <Section title="About your farming" need="optional">
            <div className="grid gap-3 sm:grid-cols-2">
              <LandField value={farmer.land} onChange={(land) => setFarmer((f) => ({ ...f, land }))} />
              <ProductsField value={farmer.products} onChange={(products) => setFarmer((f) => ({ ...f, products }))} />
              <label className="block text-xs font-medium sm:col-span-2">
                {t("Farmer Card number")}
                <input
                  maxLength={60}
                  value={farmer.farmerCard}
                  onChange={(e) => setFarmer((f) => ({ ...f, farmerCard: e.target.value }))}
                  className={`${field} mt-1`}
                />
                <span className="mt-1 block font-normal text-muted-foreground">
                  {t("Only if you have one. You can join without it.")}
                </span>
              </label>
              <NotesField value={farmer.notes} onChange={(notes) => setFarmer((f) => ({ ...f, notes }))} />
              <label className="flex items-start gap-2 text-sm sm:col-span-2">
                <input
                  type="checkbox"
                  className="mt-1 accent-primary"
                  checked={farmer.informalCredit}
                  onChange={(e) => setFarmer((f) => ({ ...f, informalCredit: e.target.checked }))}
                />
                {t("I use informal credit (dadon / mohajon)")}
              </label>
            </div>
            <VerificationNote kind="individual" />
          </Section>
        )}

        {/* registered farm, step 2: farm information */}
        {isFarm && farmStep === FARM_INFO && (
          <>
            <Section title="Representative" need="required">
              <BasicsSection
                nameLabel="Representative's full name"
                fullName={fullName}
                setFullName={setFullName}
                preferredLanguage={preferredLanguage}
                setPreferredLanguage={setPreferredLanguage}
              />
            </Section>
            <Section title="Farm information" need="required">
              <FarmDetailsFields value={farm} onChange={setFarm} disabled={submitting} />
            </Section>
            <Section title="Farm location" need="required">
              <RegistrationLocationFields
                value={location}
                onChange={(next) => {
                  setLocation(next);
                  setError("");
                }}
                onLists={setGeoLists}
                disabled={submitting}
              />
              <p className="text-xs text-muted-foreground">
                {t("The district agent for this district reviews your farm.")}
              </p>
            </Section>
            <Section title="More about the farm" need="optional">
              <div className="grid gap-3 sm:grid-cols-2">
                <LandField value={farmer.land} onChange={(land) => setFarmer((f) => ({ ...f, land }))} />
                <ProductsField value={farmer.products} onChange={(products) => setFarmer((f) => ({ ...f, products }))} />
                <NotesField value={farmer.notes} onChange={(notes) => setFarmer((f) => ({ ...f, notes }))} />
              </div>
            </Section>
          </>
        )}

        {/* step 3: registration details */}
        {isFarm && farmStep === FARM_REGISTRATIONS && (
          <Section title="Registration details" need="verification">
            <p className="text-sm text-muted-foreground">
              {t("Add the registrations your farm has. None is required to join, but they help your district agent verify the farm.")}
            </p>
            <RegistrationRowsEditor
              rows={registrations}
              onChange={(rows) => {
                setRegistrations(rows);
                setRegistrationsTouched(true);
                setError("");
              }}
              sellerType="farm"
              farmType={farm.farm_type}
              disabled={submitting}
            />
          </Section>
        )}

        {/* step 4: documents */}
        {isFarm && farmStep === FARM_DOCUMENTS && (
          <Section title="Documents" need="verification">
            <p className="text-sm text-muted-foreground">
              {t("Upload clear photos or PDFs of your certificates or licences, and a photo of the farm. You can also add them later.")}
            </p>
            <DocumentPicker queued={documents} onChange={setDocuments} max={MAX_DOCUMENTS} disabled={submitting} />
          </Section>
        )}

        {/* step 5: review */}
        {isFarm && farmStep === FARM_REVIEW && (
          <FarmReview
            fullName={fullName}
            preferredLanguage={preferredLanguage}
            farm={farm}
            land={farmer.land}
            products={productList(farmer.products)}
            notes={farmer.notes}
            registrations={cleanRegistrations(registrations, "farm", farm.farm_type).registrations}
            documents={documents}
            onEdit={(step) => {
              setError("");
              setFarmStep(step);
            }}
          />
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
        {progress && (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {progress}
          </p>
        )}

        <div className="flex flex-col-reverse gap-3 border-t pt-5 sm:flex-row sm:items-center sm:justify-between">
          {role ? (
            <Button type="button" variant="ghost" onClick={back} disabled={submitting}>
              <ArrowLeft />
              {t("Back")}
            </Button>
          ) : (
            <Button type="button" variant="ghost" onClick={() => void logout()} disabled={submitting}>
              <LogOut />
              {t("Use a different number")}
            </Button>
          )}
          {showForm &&
            (finalStep ? (
              <Button type="submit" size="lg" disabled={submitting}>
                {submitting ? <Loader2 className="animate-spin" /> : <UserPlus />}
                {t(submitting ? "Creating account…" : isFarm ? "Submit farm registration" : "Create account")}
              </Button>
            ) : (
              <Button type="submit" size="lg">
                {t("Continue")}
                <ArrowRight />
              </Button>
            ))}
        </div>
      </form>
    </AuthFrame>
  );
}

// ---------------------------------------------------------------------------
// pieces
// ---------------------------------------------------------------------------
function RoleCards({ onChoose }: { onChoose: (role: MarketRole) => void }) {
  const { t } = useLanguage();
  return (
    <ul className="grid gap-3 sm:grid-cols-3" aria-label={t("Account type")}>
      {MARKET_ROLES.map((value) => {
        const Icon = roleInfo[value].icon;
        const card = ROLE_CARDS[value];
        return (
          <li key={value} className="flex">
            <div className="flex flex-1 flex-col gap-2 rounded-xl border bg-card p-4 transition-colors hover:border-primary/60">
              <span className="grid size-10 place-items-center rounded-lg bg-secondary text-primary">
                <Icon className="size-5" aria-hidden />
              </span>
              <h2 className="font-semibold">{t(card.title)}</h2>
              <p className="flex-1 text-xs text-muted-foreground">{t(card.description)}</p>
              <Button type="button" variant="outline" className="mt-1 w-full" onClick={() => onChoose(value)}>
                {t("Choose")} <span className="sr-only">{t(card.title)}</span>
                <ArrowRight />
              </Button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function SellerTypeCards({ onChoose }: { onChoose: (type: SellerType) => void }) {
  const { t } = useLanguage();
  const cards: { type: SellerType; icon: typeof Sprout; title: string; description: string; points: string[] }[] = [
    {
      type: "individual",
      icon: Sprout,
      title: "Individual farmer",
      description: "For smallholders and family farmers. No registration number needed.",
      points: ["One short form", "Start selling straight away", "Get a Verified Farmer badge after your agent's check"],
    },
    {
      type: "farm",
      icon: Warehouse,
      title: "Registered farm",
      description: "For poultry, dairy, livestock, fish and crop farms with a registration or licence.",
      points: ["Five short steps", "Add registrations and documents", "Get a Verified Farm badge after your agent's check"],
    },
  ];
  return (
    <ul className="grid gap-3 sm:grid-cols-2" aria-label={t("Kind of seller")}>
      {cards.map((card) => (
        <li key={card.type} className="flex">
          <div className="flex flex-1 flex-col gap-2 rounded-xl border bg-card p-4 transition-colors hover:border-primary/60">
            <span className="grid size-10 place-items-center rounded-lg bg-secondary text-primary">
              <card.icon className="size-5" aria-hidden />
            </span>
            <h2 className="font-semibold">{t(card.title)}</h2>
            <p className="text-xs text-muted-foreground">{t(card.description)}</p>
            <ul className="flex-1 space-y-1 text-xs">
              {card.points.map((point) => (
                <li key={point} className="flex items-start gap-1.5">
                  <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
                  {t(point)}
                </li>
              ))}
            </ul>
            <Button type="button" variant="outline" className="mt-1 w-full" onClick={() => onChoose(card.type)}>
              {t("Choose")} <span className="sr-only">{t(card.title)}</span>
              <ArrowRight />
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

function Section({
  title,
  need,
  children,
}: {
  title: string;
  need: "required" | "verification" | "optional";
  children: ReactNode;
}) {
  const { t } = useLanguage();
  return (
    <section className="space-y-3 border-t pt-4 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold">{t(title)}</h2>
        <NeedTag need={need} />
      </div>
      {children}
    </section>
  );
}

function BasicsSection({
  nameLabel,
  fullName,
  setFullName,
  preferredLanguage,
  setPreferredLanguage,
}: {
  nameLabel: string;
  fullName: string;
  setFullName: (value: string) => void;
  preferredLanguage: PreferredLanguage;
  setPreferredLanguage: (value: PreferredLanguage) => void;
}) {
  const { t } = useLanguage();
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="block text-xs font-medium">
        {t(nameLabel)} <span className="text-destructive">*</span>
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
        <span className="mt-1 block font-normal text-muted-foreground">
          {t("Biponi opens in this language on every device you sign in on.")}
        </span>
      </label>
    </div>
  );
}

function LandField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useLanguage();
  return (
    <label className="block text-xs font-medium">
      {t("Land size (decimal)")}
      <input
        type="number"
        min="0"
        step="0.01"
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${field} mt-1`}
      />
    </label>
  );
}

function ProductsField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useLanguage();
  return (
    <label className="block text-xs font-medium">
      {t("What do you produce?")}
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t("e.g. rice, potato, eggs (separate with commas)")}
        className={`${field} mt-1`}
      />
    </label>
  );
}

function NotesField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useLanguage();
  return (
    <label className="block text-xs font-medium sm:col-span-2">
      {t("Notes for your district agent")}
      <textarea
        rows={2}
        maxLength={2000}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${field} mt-1`}
      />
    </label>
  );
}

function VerificationNote({ kind }: { kind: SellerType }) {
  const { t } = useLanguage();
  return (
    <p className="flex items-start gap-2 rounded-lg bg-secondary/60 p-3 text-xs text-secondary-foreground">
      <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
      <span>
        {t(
          kind === "farm"
            ? "After you submit, your district agent reviews the farm. When they approve it, buyers see a Verified Farm badge. Biponi does not check registration numbers with government offices."
            : "After you join, your district agent checks your details. When they approve, buyers see a Verified Farmer badge next to your name.",
        )}
      </span>
    </p>
  );
}

function FarmReview({
  fullName,
  preferredLanguage,
  farm,
  land,
  products,
  notes,
  registrations,
  documents,
  onEdit,
}: {
  fullName: string;
  preferredLanguage: PreferredLanguage;
  farm: FarmDraft;
  land: string;
  products: string[];
  notes: string;
  registrations: ReturnType<typeof cleanRegistrations>["registrations"];
  documents: QueuedDocument[];
  onEdit: (step: number) => void;
}) {
  const { t } = useLanguage();
  const farmType = farm.farm_type
    ? farm.farm_type === "other"
      ? farm.farm_type_other
      : t(FARM_TYPE_LABELS[farm.farm_type])
    : "";
  const docLabel = (kind: string) => DOCUMENT_KINDS.find((d) => d.value === kind)?.label ?? kind;
  return (
    <div className="space-y-4">
      <ReviewBlock title="Farm information" onEdit={() => onEdit(FARM_INFO)}>
        <ReviewRow label="Farm name" value={farm.farm_name.trim()} />
        <ReviewRow label="Type of farm" value={farmType} />
        <ReviewRow label="Farm address" value={farm.farm_address.trim()} />
        <ReviewRow label="Representative" value={[fullName.trim(), farm.representative_title.trim()].filter(Boolean).join(", ")} />
        <ReviewRow label="Preferred language" value={preferredLanguage === "bn" ? "বাংলা" : "English"} />
        {land.trim() && <ReviewRow label="Land size (decimal)" value={t(land.trim())} />}
        {products.length > 0 && <ReviewRow label="What do you produce?" value={products.join(", ")} />}
        {notes.trim() && <ReviewRow label="Notes for your district agent" value={notes.trim()} />}
      </ReviewBlock>
      <ReviewBlock title="Registration details" onEdit={() => onEdit(FARM_REGISTRATIONS)}>
        {registrations.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("None added")}</p>
        ) : (
          registrations.map((r) => (
            <ReviewRow key={`${r.kind}-${r.number}`} label={REGISTRATIONS[r.kind].label} value={r.number} />
          ))
        )}
      </ReviewBlock>
      <ReviewBlock title="Documents" onEdit={() => onEdit(FARM_DOCUMENTS)}>
        {documents.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("None added")}</p>
        ) : (
          documents.map((d) => <ReviewRow key={d.key} label={docLabel(d.kind)} value={d.file.name} />)
        )}
      </ReviewBlock>
      <VerificationNote kind="farm" />
    </div>
  );
}

function ReviewBlock({ title, onEdit, children }: { title: string; onEdit: () => void; children: ReactNode }) {
  const { t } = useLanguage();
  return (
    <section className="rounded-lg border p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{t(title)}</h2>
        <Button type="button" variant="ghost" size="sm" onClick={onEdit}>
          {t("Edit")} <span className="sr-only">{t(title)}</span>
        </Button>
      </div>
      <dl className="space-y-1.5">{children}</dl>
    </section>
  );
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  const { t } = useLanguage();
  return (
    <div className={cn("grid gap-0.5 text-sm sm:grid-cols-[12rem_1fr] sm:gap-3")}>
      <dt className="text-muted-foreground">{t(label)}</dt>
      <dd className="break-words font-medium">{value || "—"}</dd>
    </div>
  );
}
