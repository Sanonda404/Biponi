import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Loader2, PlusCircle } from "lucide-react";
import { BuyerShell } from "../components/buyer/BuyerShell";
import { Button } from "../components/ui/button";
import { useLanguage } from "../components/language-context";
import { useAuth } from "../hooks/use-auth";
import { api } from "../api/api";
import { buyRequestsApi } from "../api/buyRequestsApi";
import type { CatchmentLevel, CatalogCrop } from "../types/buyRequests";
import { toast } from "sonner";
import { MediaPicker, type PendingMedia } from "../components/media/MediaPicker";
import { DEFAULT_RULES } from "../lib/media-rules";
import { uploadPending } from "../lib/media-upload";

interface GeoOption {
  id: number | string;
  en: string;
  bn: string;
}

const CATCHMENT_LEVELS: { value: CatchmentLevel; label: string }[] = [
  { value: "country", label: "All Bangladesh" },
  { value: "division", label: "Division" },
  { value: "district", label: "District" },
  { value: "upazila", label: "Upazila" },
  { value: "union", label: "Union" },
];

function formatSubmitError(err: unknown): string {
  const raw = err instanceof Error ? err.message : "";
  const lower = raw.toLowerCase();
  if (
    lower.includes("needed-by") ||
    lower.includes("needed_by") ||
    lower.includes("bidding deadline") ||
    lower.includes("trg_buy_request_rules")
  ) {
    return "Schedule conflict: Needed-by date cannot be before the bidding deadline.";
  }
  return raw || "Could not create buy request.";
}

export function CreateBuyRequestPage() {
  const { t, language } = useLanguage();
  const { state } = useAuth();
  const navigate = useNavigate();

  const [crops, setCrops] = useState<CatalogCrop[]>([]);
  const [divisions, setDivisions] = useState<GeoOption[]>([]);
  const [districts, setDistricts] = useState<GeoOption[]>([]);
  const [upazilas, setUpazilas] = useState<GeoOption[]>([]);
  const [unions, setUnions] = useState<GeoOption[]>([]);

  const [cropId, setCropId] = useState("");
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
          <p className="rounded-md bg-destructive/10 p-4 text-sm text-destructive">
            {t("Only buyers can create wholesale buy requests.")}
          </p>
        </main>
      </BuyerShell>
    );
  }

  const labelGeo = (item: GeoOption) =>
    language === "bn" ? item.bn || item.en : item.en || item.bn;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;

    const qty = Number(quantityKg);
    const hasMinPrice = priceLow.trim() !== "";
    const low = hasMinPrice ? Number(priceLow) : 0;
    const high = Number(priceHigh);

    if (!cropId || !Number.isFinite(qty) || qty <= 0) {
      setError("Select a crop and enter a valid quantity in kg.");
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
        "Enter a valid maximum price per kg (and an optional minimum price that is not higher).",
      );
      return;
    }
    if (!deliveryUnionId || !deliveryAddress.trim()) {
      setError("Select a delivery union and enter the delivery address.");
      return;
    }
    if (!neededBy || !bidsCloseAt) {
      setError("Select both the needed-by date and bid closing date/time.");
      return;
    }

    const closeDatePart = bidsCloseAt.split("T")[0];
    if (closeDatePart && neededBy < closeDatePart) {
      setError(
        "Schedule conflict: Needed-by date cannot be before the bidding deadline.",
      );
      return;
    }

    const payload = {
      crop_id: Number(cropId),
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
          className="space-y-6 rounded-lg border bg-card p-6 shadow-sm sm:p-8"
          noValidate
        >
          <div>
            <h1 className="font-display text-2xl font-bold">
              {t("Create wholesale buy request")}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {t(
                "Post your target crop volume, catchment area, price range, and quality notes. Multiple farmers can fulfill portions individually.",
              )}
            </p>
          </div>

          <fieldset className="grid gap-4 border-t pt-4 sm:grid-cols-2">
            <legend className="text-sm font-semibold">
              {t("Crop & volume")}
            </legend>

            <label className="block text-xs font-medium">
              {t("Crop")}
              <select
                value={cropId}
                onChange={(e) => setCropId(e.target.value)}
                className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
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

            <label className="block text-xs font-medium">
              {t("Target quantity (kg)")}
              <input
                type="number"
                min="1"
                step="0.01"
                value={quantityKg}
                onChange={(e) => setQuantityKg(e.target.value)}
                placeholder="1000"
                className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
              />
            </label>

            <label className="block text-xs font-medium">
              {t("Minimum price per kg (BDT) (optional)")}
              <input
                type="number"
                min="0"
                step="0.01"
                value={priceLow}
                onChange={(e) => setPriceLow(e.target.value)}
                placeholder={t("Optional")}
                className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
              />
            </label>

            <label className="block text-xs font-medium">
              {t("Maximum price per kg (BDT)")}
              <input
                type="number"
                min="0"
                step="0.01"
                value={priceHigh}
                onChange={(e) => setPriceHigh(e.target.value)}
                className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
              />
            </label>

            <label className="block text-xs font-medium">
              {t("Needed by date")}
              <input
                type="date"
                value={neededBy}
                onChange={(e) => setNeededBy(e.target.value)}
                className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
              />
            </label>

            <label className="block text-xs font-medium">
              {t("Bids close at")}
              <input
                type="datetime-local"
                value={bidsCloseAt}
                onChange={(e) => setBidsCloseAt(e.target.value)}
                className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
              />
            </label>
          </fieldset>

          <fieldset className="grid gap-4 border-t pt-4 sm:grid-cols-2">
            <legend className="text-sm font-semibold">
              {t("Catchment area")}
            </legend>

            <label className="block text-xs font-medium sm:col-span-2">
              {t("Catchment level")}
              <select
                value={catchmentLevel}
                onChange={(e) => {
                  setCatchmentLevel(e.target.value as CatchmentLevel);
                  setCatchmentDivisionId("");
                  setCatchmentDistrictId("");
                  setCatchmentUpazilaId("");
                  setCatchmentUnionId("");
                }}
                className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
              >
                {CATCHMENT_LEVELS.map((lvl) => (
                  <option key={lvl.value} value={lvl.value}>
                    {t(lvl.label)}
                  </option>
                ))}
              </select>
            </label>

            {catchmentLevel !== "country" && (
              <label className="block text-xs font-medium">
                {t("Division")}
                <select
                  value={catchmentDivisionId}
                  onChange={(e) => {
                    setCatchmentDivisionId(e.target.value);
                    setCatchmentDistrictId("");
                    setCatchmentUpazilaId("");
                    setCatchmentUnionId("");
                  }}
                  className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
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
              <label className="block text-xs font-medium">
                {t("District")}
                <select
                  value={catchmentDistrictId}
                  onChange={(e) => {
                    setCatchmentDistrictId(e.target.value);
                    setCatchmentUpazilaId("");
                    setCatchmentUnionId("");
                  }}
                  className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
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
              <label className="block text-xs font-medium">
                {t("Upazila")}
                <select
                  value={catchmentUpazilaId}
                  onChange={(e) => {
                    setCatchmentUpazilaId(e.target.value);
                    setCatchmentUnionId("");
                  }}
                  className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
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
              <label className="block text-xs font-medium">
                {t("Union")}
                <select
                  value={catchmentUnionId}
                  onChange={(e) => setCatchmentUnionId(e.target.value)}
                  className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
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

          <fieldset className="grid gap-4 border-t pt-4 sm:grid-cols-2">
            <legend className="text-sm font-semibold">
              {t("Delivery & quality")}
            </legend>

            <label className="block text-xs font-medium">
              {t("Division")} ({t("Delivery union")})
              <select
                value={deliveryDivisionId}
                onChange={(e) => {
                  setDeliveryDivisionId(e.target.value);
                  setDeliveryDistrictId("");
                  setDeliveryUpazilaId("");
                  setDeliveryUnionId("");
                }}
                className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
              >
                <option value="">{t("নির্বাচন করুন")}</option>
                {divisions.map((d) => (
                  <option key={String(d.id)} value={String(d.id)}>
                    {labelGeo(d)}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-medium">
              {t("District")}
              <select
                value={deliveryDistrictId}
                onChange={(e) => {
                  setDeliveryDistrictId(e.target.value);
                  setDeliveryUpazilaId("");
                  setDeliveryUnionId("");
                }}
                className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
              >
                <option value="">{t("নির্বাচন করুন")}</option>
                {districts.map((d) => (
                  <option key={String(d.id)} value={String(d.id)}>
                    {labelGeo(d)}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-medium">
              {t("Upazila")}
              <select
                value={deliveryUpazilaId}
                onChange={(e) => {
                  setDeliveryUpazilaId(e.target.value);
                  setDeliveryUnionId("");
                }}
                className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
              >
                <option value="">{t("নির্বাচন করুন")}</option>
                {upazilas.map((u) => (
                  <option key={String(u.id)} value={String(u.id)}>
                    {labelGeo(u)}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-medium">
              {t("Delivery union")}
              <select
                value={deliveryUnionId}
                onChange={(e) => setDeliveryUnionId(e.target.value)}
                className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
              >
                <option value="">{t("নির্বাচন করুন")}</option>
                {unions.map((un) => (
                  <option key={String(un.id)} value={String(un.id)}>
                    {labelGeo(un)}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-medium sm:col-span-2">
              {t("Delivery address")}
              <input
                type="text"
                value={deliveryAddress}
                onChange={(e) => setDeliveryAddress(e.target.value)}
                className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
              />
            </label>

            <label className="block text-xs font-medium sm:col-span-2">
              {t("Quality requirements & notes")}
              <textarea
                rows={3}
                value={qualityNotes}
                onChange={(e) => setQualityNotes(e.target.value)}
                className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
              />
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
              className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {t(error)}
            </p>
          )}

          <div className="flex justify-end border-t pt-4">
            <Button type="submit" size="lg" disabled={submitting}>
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