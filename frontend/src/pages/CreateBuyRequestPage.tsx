import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Building2, Loader2, PlusCircle, UserCheck } from "lucide-react";
import { BuyerShell } from "../components/buyer/BuyerShell";
import { Button } from "../components/ui/button";
import { useLanguage } from "../components/language-context";
import { useAuth } from "../hooks/use-auth";
import { api } from "../api/api";
import { buyRequestsApi } from "../api/buyRequestsApi";
import type {
  WholesaleSellingUnit,
} from "../types/buyRequests";
import type { CatchmentLevel, CatalogCrop } from "../types/buyRequests";
import { toast } from "sonner";
import { MediaPicker, type PendingMedia } from "../components/media/MediaPicker";
import { DEFAULT_RULES } from "../lib/media-rules";
import { uploadPending } from "../lib/media-upload";
import { BuyerVerificationCard } from "../components/verification/BuyerVerificationCard";

interface GeoOption {
  id: number | string;
  en: string;
  bn: string;
}

const CATCHMENT_LEVELS: { value: CatchmentLevel; label: string; hint: string }[] = [
  {
    value: "country",
    label: "All Bangladesh",
    hint: "Any farmer across Bangladesh can send an offer.",
  },
  {
    value: "division",
    label: "Division",
    hint: "Only farmers in the chosen division can send an offer.",
  },
  {
    value: "district",
    label: "District",
    hint: "Only farmers in the chosen district can send an offer.",
  },
  {
    value: "upazila",
    label: "Upazila",
    hint: "Only farmers in the chosen upazila can send an offer.",
  },
  {
    value: "union",
    label: "Union",
    hint: "Only farmers in the chosen union can send an offer.",
  },
];

const SELLING_UNITS: { value: WholesaleSellingUnit; label: string }[] = [
  { value: "kg", label: "Kilogram (kg)" },
  { value: "maund", label: "Maund (মণ)" },
  { value: "piece", label: "Piece (পিস)" },
];

function readBuyerCompany(user: unknown): string | null {
  if (!user || typeof user !== "object") return null;
  const u = user as Record<string, unknown>;
  for (const key of ["buyer_company", "company_name", "business_name", "company"]) {
    const val = u[key];
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  return null;
}

function readBuyerType(user: unknown): string | null {
  if (!user || typeof user !== "object") return null;
  const u = user as Record<string, unknown>;
  for (const key of ["buyer_type", "account_type", "role"]) {
    const val = u[key];
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  return null;
}

function formatSubmitError(err: unknown): string {
  const raw = err instanceof Error ? err.message : "";
  const lower = raw.toLowerCase();
  if (
    lower.includes("needed-by") ||
    lower.includes("needed_by") ||
    lower.includes("bidding deadline") ||
    lower.includes("trg_buy_request_rules")
  ) {
    return "Schedule conflict: The latest date you need the crop cannot be earlier than the bid closing time.";
  }
  return raw || "Could not create buy request.";
}

export function CreateBuyRequestPage() {
  const { t, language } = useLanguage();
  const { state } = useAuth();
  const navigate = useNavigate();

  const authUser = state.status === "authenticated" ? state.user : null;
  const buyerCompany = readBuyerCompany(authUser);
  const buyerType = readBuyerType(authUser);

  const [crops, setCrops] = useState<CatalogCrop[]>([]);
  const [divisions, setDivisions] = useState<GeoOption[]>([]);
  const [districts, setDistricts] = useState<GeoOption[]>([]);
  const [upazilas, setUpazilas] = useState<GeoOption[]>([]);
  const [unions, setUnions] = useState<GeoOption[]>([]);

  const [cropId, setCropId] = useState("");
  const [sellingUnit, setSellingUnit] = useState<WholesaleSellingUnit>("kg");
  const [quantityKg, setQuantityKg] = useState("");
  const [priceLow, setPriceLow] = useState("");
  const [priceHigh, setPriceHigh] = useState("");
  const [neededBy, setNeededBy] = useState("");
  const [bidsCloseAt, setBidsCloseAt] = useState("");
  const [qualityNotes, setQualityNotes] = useState("");

  const [catchmentLevel, setCatchmentLevel] =
    useState<CatchmentLevel>("upazila");
  const [catchmentDivisionId, setCatchmentDivisionId] = useState("");
  const [catchmentDistrictId, setCatchmentDistrictId] = useState("");
  const [catchmentUpazilaId, setCatchmentUpazilaId] = useState("");
  const [catchmentUnionId, setCatchmentUnionId] = useState("");

  const [deliveryDivisionId, setDeliveryDivisionId] = useState("");
  const [deliveryDistrictId, setDeliveryDistrictId] = useState("");
  const [deliveryUpazilaId, setDeliveryUpazilaId] = useState("");
  const [deliveryUnionId, setDeliveryUnionId] = useState("");
  const [deliveryAddress, setDeliveryAddress] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  // Optional photos and videos: uploaded right after the request is created.
  const [media, setMedia] = useState<PendingMedia[]>([]);

  useEffect(() => {
    void buyRequestsApi.listCatalogCrops().then(setCrops).catch(() => {});
    void api
      .get<GeoOption[]>("/api/geography/divisions")
      .then(({ data }) => Array.isArray(data) && setDivisions(data))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const activeDiv = catchmentDivisionId || deliveryDivisionId;
    if (!activeDiv) {
      setDistricts([]);
      return;
    }
    void api
      .get<GeoOption[]>("/api/geography/districts", {
        params: { division_id: activeDiv },
      })
      .then(({ data }) => Array.isArray(data) && setDistricts(data))
      .catch(() => setDistricts([]));
  }, [catchmentDivisionId, deliveryDivisionId]);

  useEffect(() => {
    const activeDist = catchmentDistrictId || deliveryDistrictId;
    if (!activeDist) {
      setUpazilas([]);
      return;
    }
    void api
      .get<GeoOption[]>("/api/geography/upazilas", {
        params: { district_id: activeDist },
      })
      .then(({ data }) => Array.isArray(data) && setUpazilas(data))
      .catch(() => setUpazilas([]));
  }, [catchmentDistrictId, deliveryDistrictId]);

  useEffect(() => {
    const activeUpz = catchmentUpazilaId || deliveryUpazilaId;
    if (!activeUpz) {
      setUnions([]);
      return;
    }
    void api
      .get<GeoOption[]>("/api/geography/unions", {
        params: { upazila_id: activeUpz },
      })
      .then(({ data }) => Array.isArray(data) && setUnions(data))
      .catch(() => setUnions([]));
  }, [catchmentUpazilaId, deliveryUpazilaId]);

  if (state.status === "authenticated" && state.user.role !== "buyer") {
    return (
      <BuyerShell>
        <main className="mx-auto max-w-2xl px-4 py-8">
          <p className="rounded-xl bg-destructive/10 p-4 text-sm font-medium text-destructive">
            {t("Only buyers can create wholesale buy requests.")}
          </p>
        </main>
      </BuyerShell>
    );
  }

  // Publishing needs Premium Verification (users.is_verified); the server refuses others too.
  if (state.status === "authenticated" && !state.user.is_verified) {
    return (
      <BuyerShell>
        <main className="mx-auto max-w-2xl space-y-4 px-4 py-8">
          <BuyerVerificationCard verified={false} />
          <p className="text-sm text-muted-foreground">
            {t("Only Premium Verified buyers can publish purchase posts. Your district agent can verify your business.")}
          </p>
        </main>
      </BuyerShell>
    );
  }

  const labelGeo = (item: GeoOption) =>
    language === "bn" ? item.bn || item.en : item.en || item.bn;

  const unitShortLabel =
    sellingUnit === "maund"
      ? t("maund")
      : sellingUnit === "piece"
        ? t("piece")
        : t("kg");

  const activeCatchmentHint =
    CATCHMENT_LEVELS.find((lvl) => lvl.value === catchmentLevel)?.hint ?? "";

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;

    const qty = Number(quantityKg);
    const hasMinPrice = priceLow.trim() !== "";
    const low = hasMinPrice ? Number(priceLow) : 0;
    const high = Number(priceHigh);

    if (!cropId || !Number.isFinite(qty) || qty <= 0) {
      setError(
        `Select a crop and enter a valid total amount in ${unitShortLabel}.`,
      );
      return;
    }
    if (
      (hasMinPrice && (!Number.isFinite(low) || low < 0)) ||
      priceHigh.trim() === "" ||
      !Number.isFinite(high) ||
      high < 0 ||
      high < low
    ) {
      setError(
        `Enter a valid highest price per ${unitShortLabel} (and an optional lowest price that is not higher).`,
      );
      return;
    }
    if (!deliveryUnionId || !deliveryAddress.trim()) {
      setError("Select a delivery union and enter the full delivery address.");
      return;
    }
    if (!neededBy || !bidsCloseAt) {
      setError(
        "Choose both when offers close and the latest date you need the crop.",
      );
      return;
    }

    const closeDatePart = bidsCloseAt.split("T")[0];
    if (closeDatePart && neededBy < closeDatePart) {
      setError(
        "Schedule conflict: The latest date you need the crop cannot be earlier than the bid closing time.",
      );
      return;
    }

    const payload = {
      crop_id: Number(cropId),
      selling_unit: sellingUnit,
      quantity_kg: qty,
      price_low: low,
      price_high: high,
      delivery_union_id: Number(deliveryUnionId),
      delivery_address: deliveryAddress.trim(),
      needed_by: neededBy,
      bids_close_at: new Date(bidsCloseAt).toISOString(),
      quality_notes: qualityNotes.trim() || null,
      catchment_level: catchmentLevel,
      catchment_division_id:
        catchmentLevel === "division" && catchmentDivisionId
          ? Number(catchmentDivisionId)
          : null,
      catchment_district_id:
        catchmentLevel === "district" && catchmentDistrictId
          ? Number(catchmentDistrictId)
          : null,
      catchment_upazila_id:
        catchmentLevel === "upazila" && catchmentUpazilaId
          ? Number(catchmentUpazilaId)
          : null,
      catchment_union_id:
        catchmentLevel === "union" && catchmentUnionId
          ? Number(catchmentUnionId)
          : null,
    };

    setSubmitting(true);
    setError("");
    try {
      const created = await buyRequestsApi.createBuyRequest(payload);
      if (media.length > 0) {
        // The request already exists: a failed file is reported, never a failed request.
        const report = await uploadPending("buy_request", created.request_id, media, DEFAULT_RULES, {
          onItem: (id, patch) => setMedia((list) => list.map((item) => (item.id === id ? { ...item, ...patch } : item))),
        });
        if (report.failed.length > 0) {
          toast.error(t("Your buy request was published, but some photos or videos could not be uploaded. You can add them again on the request page."));
        }
      }
      navigate(`/buy-requests/${created.request_id}`);
    } catch (err) {
      setError(formatSubmitError(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <BuyerShell>
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-6">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
        >
          <ArrowLeft className="size-4" />
          {t("Back to marketplace")}
        </Link>

        <form
          onSubmit={handleSubmit}
          className="space-y-6 rounded-2xl border bg-card p-6 shadow-xs sm:p-8"
          noValidate
        >
          <div className="space-y-2">
            <h1 className="font-display text-2xl font-bold text-foreground">
              {t("Post a bulk crop demand")}
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {t(
                "Tell farmers what crop you want to buy, how much you need, your price range, and where to deliver. Several farmers can supply parts of your order.",
              )}
            </p>

            {authUser && (
              <div className="flex flex-wrap items-center gap-4 rounded-xl border bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <UserCheck className="size-4 text-primary" aria-hidden />
                  {t("Buyer")}: <strong>{authUser.full_name}</strong>
                </span>
                {buyerCompany && (
                  <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                    <Building2 className="size-4 text-primary" aria-hidden />
                    {t("Company / Business")}: <strong>{buyerCompany}</strong>
                  </span>
                )}
                {buyerType && (
                  <span>
                    {t("Buyer type")}:{" "}
                    <strong className="text-foreground">{t(buyerType)}</strong>
                  </span>
                )}
              </div>
            )}
          </div>

          <fieldset className="grid gap-4 border-t pt-5 sm:grid-cols-2">
            <legend className="text-base font-bold text-foreground">
              {t("1. Crop, unit, amount & price")}
            </legend>

            <label className="block space-y-1 text-xs font-semibold text-foreground">
              <span>{t("Which crop do you want to buy?")}</span>
              <select
                value={cropId}
                onChange={(e) => setCropId(e.target.value)}
                className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm font-normal"
              >
                <option value="">{t("নির্বাচন করুন")}</option>
                {crops.map((crop) => (
                  <option key={crop.crop_id} value={String(crop.crop_id)}>
                    {language === "bn"
                      ? crop.name_bn || crop.name_en
                      : crop.name_en || crop.name_bn}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1 text-xs font-semibold text-foreground">
              <span>{t("How is it counted? (Unit)")}</span>
              <select
                value={sellingUnit}
                onChange={(e) =>
                  setSellingUnit(e.target.value as WholesaleSellingUnit)
                }
                className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm font-normal"
              >
                {SELLING_UNITS.map((unit) => (
                  <option key={unit.value} value={unit.value}>
                    {t(unit.label)}
                  </option>
                ))}
              </select>
              <span className="block text-[11px] font-normal text-muted-foreground">
                {t("Choose kg, maund, or piece for amounts and prices below.")}
              </span>
            </label>

            <label className="block space-y-1 text-xs font-semibold text-foreground">
              <span>
                {t("Total amount needed")} ({unitShortLabel})
              </span>
              <input
                type="number"
                min="1"
                step="0.01"
                value={quantityKg}
                onChange={(e) => setQuantityKg(e.target.value)}
                placeholder="100"
                className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm font-normal"
              />
              <span className="block text-[11px] font-normal text-muted-foreground">
                {t("Total quantity you want to buy across all farmer offers.")}
              </span>
            </label>

            <label className="block space-y-1 text-xs font-semibold text-foreground">
              <span>
                {t("Lowest price you can pay (BDT per")} {unitShortLabel}
                {")"} — {t("optional")}
              </span>
              <input
                type="number"
                min="0"
                step="0.01"
                value={priceLow}
                onChange={(e) => setPriceLow(e.target.value)}
                placeholder={t("Optional")}
                className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm font-normal"
              />
              <span className="block text-[11px] font-normal text-muted-foreground">
                {t("Leave blank if you only want to set a maximum price.")}
              </span>
            </label>

            <label className="block space-y-1 text-xs font-semibold text-foreground">
              <span>
                {t("Highest price you can pay (BDT per")} {unitShortLabel}
                {")"}
              </span>
              <input
                type="number"
                min="0"
                step="0.01"
                value={priceHigh}
                onChange={(e) => setPriceHigh(e.target.value)}
                className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm font-normal"
              />
              <span className="block text-[11px] font-normal text-muted-foreground">
                {t("The most Taka you are willing to pay for one unit.")}
              </span>
            </label>

            <label className="block space-y-1 text-xs font-semibold text-foreground">
              <span>{t("Last time farmers can send offers")}</span>
              <input
                type="datetime-local"
                value={bidsCloseAt}
                onChange={(e) => setBidsCloseAt(e.target.value)}
                className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm font-normal"
              />
              <span className="block text-[11px] font-normal text-muted-foreground">
                {t("After this time, new farmer offers stop.")}
              </span>
            </label>

            <label className="block space-y-1 text-xs font-semibold text-foreground sm:col-span-2">
              <span>{t("Latest date you need the crop")}</span>
              <input
                type="date"
                value={neededBy}
                onChange={(e) => setNeededBy(e.target.value)}
                className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm font-normal"
              />
              <span className="block text-[11px] font-normal text-muted-foreground">
                {t("Must be on or after the offer closing date.")}
              </span>
            </label>
          </fieldset>

          <fieldset className="grid gap-4 border-t pt-5 sm:grid-cols-2">
            <legend className="text-base font-bold text-foreground">
              {t("2. Which area can farmers offer from?")}
            </legend>

            <label className="block space-y-1 text-xs font-semibold text-foreground sm:col-span-2">
              <span>{t("Allowed area level")}</span>
              <select
                value={catchmentLevel}
                onChange={(e) => {
                  setCatchmentLevel(e.target.value as CatchmentLevel);
                  setCatchmentDivisionId("");
                  setCatchmentDistrictId("");
                  setCatchmentUpazilaId("");
                  setCatchmentUnionId("");
                }}
                className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm font-normal"
              >
                {CATCHMENT_LEVELS.map((lvl) => (
                  <option key={lvl.value} value={lvl.value}>
                    {t(lvl.label)}
                  </option>
                ))}
              </select>
              <span className="block text-[11px] font-normal text-muted-foreground">
                {t(activeCatchmentHint)}
              </span>
            </label>

            {catchmentLevel !== "country" && (
              <label className="block space-y-1 text-xs font-semibold text-foreground">
                <span>{t("Division")}</span>
                <select
                  value={catchmentDivisionId}
                  onChange={(e) => {
                    setCatchmentDivisionId(e.target.value);
                    setCatchmentDistrictId("");
                    setCatchmentUpazilaId("");
                    setCatchmentUnionId("");
                  }}
                  className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm font-normal"
                >
                  <option value="">{t("নির্বাচন করুন")}</option>
                  {divisions.map((d) => (
                    <option key={String(d.id)} value={String(d.id)}>
                      {labelGeo(d)}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {(catchmentLevel === "district" ||
              catchmentLevel === "upazila" ||
              catchmentLevel === "union") && (
              <label className="block space-y-1 text-xs font-semibold text-foreground">
                <span>{t("District")}</span>
                <select
                  value={catchmentDistrictId}
                  onChange={(e) => {
                    setCatchmentDistrictId(e.target.value);
                    setCatchmentUpazilaId("");
                    setCatchmentUnionId("");
                  }}
                  className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm font-normal"
                >
                  <option value="">{t("নির্বাচন করুন")}</option>
                  {districts.map((d) => (
                    <option key={String(d.id)} value={String(d.id)}>
                      {labelGeo(d)}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {(catchmentLevel === "upazila" || catchmentLevel === "union") && (
              <label className="block space-y-1 text-xs font-semibold text-foreground">
                <span>{t("Upazila")}</span>
                <select
                  value={catchmentUpazilaId}
                  onChange={(e) => {
                    setCatchmentUpazilaId(e.target.value);
                    setCatchmentUnionId("");
                  }}
                  className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm font-normal"
                >
                  <option value="">{t("নির্বাচন করুন")}</option>
                  {upazilas.map((u) => (
                    <option key={String(u.id)} value={String(u.id)}>
                      {labelGeo(u)}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {catchmentLevel === "union" && (
              <label className="block space-y-1 text-xs font-semibold text-foreground">
                <span>{t("Union")}</span>
                <select
                  value={catchmentUnionId}
                  onChange={(e) => setCatchmentUnionId(e.target.value)}
                  className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm font-normal"
                >
                  <option value="">{t("নির্বাচন করুন")}</option>
                  {unions.map((un) => (
                    <option key={String(un.id)} value={String(un.id)}>
                      {labelGeo(un)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </fieldset>

          <fieldset className="grid gap-4 border-t pt-5 sm:grid-cols-2">
            <legend className="text-base font-bold text-foreground">
              {t("3. Where to deliver & crop quality")}
            </legend>

            <label className="block space-y-1 text-xs font-semibold text-foreground">
              <span>{t("Division")}</span>
              <select
                value={deliveryDivisionId}
                onChange={(e) => {
                  setDeliveryDivisionId(e.target.value);
                  setDeliveryDistrictId("");
                  setDeliveryUpazilaId("");
                  setDeliveryUnionId("");
                }}
                className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm font-normal"
              >
                <option value="">{t("নির্বাচন করুন")}</option>
                {divisions.map((d) => (
                  <option key={String(d.id)} value={String(d.id)}>
                    {labelGeo(d)}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1 text-xs font-semibold text-foreground">
              <span>{t("District")}</span>
              <select
                value={deliveryDistrictId}
                onChange={(e) => {
                  setDeliveryDistrictId(e.target.value);
                  setDeliveryUpazilaId("");
                  setDeliveryUnionId("");
                }}
                className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm font-normal"
              >
                <option value="">{t("নির্বাচন করুন")}</option>
                {districts.map((d) => (
                  <option key={String(d.id)} value={String(d.id)}>
                    {labelGeo(d)}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1 text-xs font-semibold text-foreground">
              <span>{t("Upazila")}</span>
              <select
                value={deliveryUpazilaId}
                onChange={(e) => {
                  setDeliveryUpazilaId(e.target.value);
                  setDeliveryUnionId("");
                }}
                className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm font-normal"
              >
                <option value="">{t("নির্বাচন করুন")}</option>
                {upazilas.map((u) => (
                  <option key={String(u.id)} value={String(u.id)}>
                    {labelGeo(u)}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1 text-xs font-semibold text-foreground">
              <span>{t("Delivery union")}</span>
              <select
                value={deliveryUnionId}
                onChange={(e) => setDeliveryUnionId(e.target.value)}
                className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm font-normal"
              >
                <option value="">{t("নির্বাচন করুন")}</option>
                {unions.map((un) => (
                  <option key={String(un.id)} value={String(un.id)}>
                    {labelGeo(un)}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1 text-xs font-semibold text-foreground sm:col-span-2">
              <span>{t("Delivery address")}</span>
              <input
                type="text"
                value={deliveryAddress}
                onChange={(e) => setDeliveryAddress(e.target.value)}
                placeholder={t("Market, warehouse, road, or landmark")}
                className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm font-normal"
              />
              <span className="block text-[11px] font-normal text-muted-foreground">
                {t("Exact drop-off spot so farmers and drivers know where to send the crop.")}
              </span>
            </label>

            <label className="block space-y-1 text-xs font-semibold text-foreground sm:col-span-2">
              <span>{t("Quality requirements & notes")}</span>
              <textarea
                rows={3}
                value={qualityNotes}
                onChange={(e) => setQualityNotes(e.target.value)}
                placeholder={t("Example: Dry, fresh, clean bags, no rot")}
                className="w-full rounded-xl border border-input bg-background p-3.5 text-sm font-normal"
              />
              <span className="block text-[11px] font-normal text-muted-foreground">
                {t("Tell farmers what condition or size you expect.")}
              </span>
            </label>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold">{t("Photos and videos (optional)")}</legend>
            <p className="text-xs text-muted-foreground">
              {t("Show farmers the quality or packing you want. You can skip this.")}
            </p>
            <MediaPicker rules={DEFAULT_RULES} value={media} onChange={setMedia} busy={submitting} />
          </fieldset>

          {error && (
            <p
              role="alert"
              className="rounded-xl bg-destructive/10 px-4 py-3 text-sm font-semibold text-destructive"
            >
              {t(error)}
            </p>
          )}

          <div className="flex justify-end border-t pt-4">
            <Button
              type="submit"
              size="lg"
              disabled={submitting}
              className="min-h-12 gap-2 rounded-xl px-6 text-base font-bold"
            >
              {submitting ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <PlusCircle className="size-4" />
              )}
              {t(submitting ? "Publishing…" : "Publish buy request")}
            </Button>
          </div>
        </form>
      </main>
    </BuyerShell>
  );
}