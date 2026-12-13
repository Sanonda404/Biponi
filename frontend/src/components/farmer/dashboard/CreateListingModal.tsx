import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Check, ChevronDown, Loader2, Plus, Sparkles } from "lucide-react";
import { useLanguage } from "../../language-context";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../ui/dialog";
import { field } from "../../market-ui";
import {
  farmerApi,
  mapListingResponseToActiveItem,
} from "../../../api/farmer_api";
import { getApiErrorMessage } from "../../../api/api";
import { formatSeasonRange } from "../../../lib/months";
import type {
  ActiveListingItem,
  CreateListingFormState,
  CreateListingRequest,
  Crop,
  CropCategory,
} from "../../../types/farmer";

interface CreateListingModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultDistrictId?: number | null;
  defaultUnionId?: number | null;
  onCreated: (listing: ActiveListingItem) => void;
}

function createInitialFormState(defaultUnionId?: number | null): CreateListingFormState {
  return {
    crop_id: "",
    custom_crop_name_en: "",
    custom_crop_name_bn: "",
    union_id: defaultUnionId ?? "",
    collection_point_id: "",
    quantity_kg: "",
    asking_price_per_kg: "",
    harvest_date: "",
    available_from: "",
    expires_at: "",
  };
}

export function CreateListingModal({
  open,
  onOpenChange,
  defaultUnionId,
  onCreated,
}: CreateListingModalProps) {
  const { t, language } = useLanguage();
  const monthLang: "en" | "bn" = language === "bn" ? "bn" : "en";

  const [crops, setCrops] = useState<Crop[]>([]);
  const [loadingCrops, setLoadingCrops] = useState(false);
  const [cropSearch, setCropSearch] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);

  const [form, setForm] = useState<CreateListingFormState>(() =>
    createInitialFormState(defaultUnionId),
  );
  const [newCropCategory, setNewCropCategory] = useState<CropCategory>("Vegetable");

  const [submitting, setSubmitting] = useState(false);
  const [submitStepLabel, setSubmitStepLabel] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;

    let active = true;
    const controller = new AbortController();
    setLoadingCrops(true);
    setError("");
    setForm(createInitialFormState(defaultUnionId));
    setCropSearch("");

    farmerApi
      .listCrops(undefined, controller.signal)
      .then((data) => {
        if (!active) return;
        setCrops(data);
      })
      .catch((err) => {
        if (!active || controller.signal.aborted) return;
        setError(getApiErrorMessage(err, t("Failed to load crops list.")));
      })
      .finally(() => {
        if (active) setLoadingCrops(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [open, defaultUnionId, t]);

  const selectedCrop = useMemo(
    () => crops.find((c) => c.crop_id === form.crop_id) ?? null,
    [crops, form.crop_id],
  );

  const filteredCrops = useMemo(() => {
    const q = cropSearch.trim().toLowerCase();
    if (!q) return crops;

    const startsWithMatches = crops.filter(
      (c) =>
        c.name_en.toLowerCase().startsWith(q) ||
        c.name_bn.toLowerCase().startsWith(q),
    );

    if (startsWithMatches.length > 0) {
      return startsWithMatches;
    }

    return crops.filter(
      (c) =>
        c.name_en.toLowerCase().includes(q) ||
        c.name_bn.toLowerCase().includes(q),
    );
  }, [crops, cropSearch]);

  const exactMatchCrop = useMemo(() => {
    const q = cropSearch.trim().toLowerCase();
    if (!q) return null;
    return (
      crops.find(
        (c) =>
          c.name_en.trim().toLowerCase() === q ||
          c.name_bn.trim().toLowerCase() === q,
      ) ?? null
    );
  }, [crops, cropSearch]);

  const isNewCropMode =
    form.crop_id === "" &&
    cropSearch.trim().length > 0 &&
    exactMatchCrop === null;

  function cropDisplayName(crop: Pick<Crop, "name_en" | "name_bn">): string {
    return language === "bn" ? crop.name_bn : crop.name_en;
  }

  function handleSelectCrop(crop: Crop) {
    setForm((prev) => ({
      ...prev,
      crop_id: crop.crop_id,
      custom_crop_name_en: crop.name_en,
      custom_crop_name_bn: crop.name_bn,
    }));
    setCropSearch(`${crop.name_bn} (${crop.name_en})`);
    setDropdownOpen(false);
    setError("");
  }

  function handleCropInputChange(value: string) {
    setCropSearch(value);
    setDropdownOpen(true);

    const trimmed = value.trim().toLowerCase();
    const matched = crops.find(
      (c) =>
        c.name_en.toLowerCase() === trimmed ||
        c.name_bn.toLowerCase() === trimmed ||
        `${c.name_bn} (${c.name_en})`.toLowerCase() === trimmed,
    );

    if (matched) {
      setForm((prev) => ({
        ...prev,
        crop_id: matched.crop_id,
        custom_crop_name_en: matched.name_en,
        custom_crop_name_bn: matched.name_bn,
      }));
    } else {
      setForm((prev) => ({
        ...prev,
        crop_id: "",
        custom_crop_name_en: value.trim(),
      }));
    }
  }

  function normalizeOptionalDatetime(value: string): string | null {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const date = new Date(trimmed);
    return Number.isNaN(date.getTime()) ? trimmed : date.toISOString();
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");

    const qty = Number(form.quantity_kg);
    const price = Number(form.asking_price_per_kg);

    if (!Number.isFinite(qty) || qty <= 0) {
      setError(t("Please enter a valid quantity in kg greater than 0."));
      return;
    }

    if (!Number.isFinite(price) || price <= 0) {
      setError(t("Please enter a valid asking price per kg greater than 0."));
      return;
    }

    let unionIdValue: number | null = null;
    if (String(form.union_id).trim() !== "") {
      const parsedUnion = Number(form.union_id);
      if (!Number.isInteger(parsedUnion) || parsedUnion <= 0) {
        setError(t("Union ID must be a positive integer."));
        return;
      }
      unionIdValue = parsedUnion;
    }

    setSubmitting(true);

    try {
      let resolvedCropId: number;
      let resolvedCropMeta: Pick<Crop, "name_en" | "name_bn"> | null = null;

      if (typeof form.crop_id === "number") {
        resolvedCropId = form.crop_id;
        resolvedCropMeta = selectedCrop
          ? { name_en: selectedCrop.name_en, name_bn: selectedCrop.name_bn }
          : null;
      } else if (exactMatchCrop) {
        resolvedCropId = exactMatchCrop.crop_id;
        resolvedCropMeta = {
          name_en: exactMatchCrop.name_en,
          name_bn: exactMatchCrop.name_bn,
        };
      } else {
        const nameEn = form.custom_crop_name_en.trim() || cropSearch.trim();
        const nameBn = form.custom_crop_name_bn.trim() || nameEn;

        if (!nameEn) {
          setError(t("Please select a crop or enter a new crop name."));
          setSubmitting(false);
          return;
        }

        setSubmitStepLabel(t("Adding new crop to catalog..."));
        const createdCrop = await farmerApi.createCrop({
          name_en: nameEn,
          name_bn: nameBn,
          category: newCropCategory,
          default_unit: "kg",
        });

        setCrops((prev) => [...prev, createdCrop]);
        resolvedCropId = createdCrop.crop_id;
        resolvedCropMeta = {
          name_en: createdCrop.name_en,
          name_bn: createdCrop.name_bn,
        };
      }

      setSubmitStepLabel(t("Publishing listing..."));
      const listingPayload: CreateListingRequest = {
        crop_id: resolvedCropId,
        quantity_kg: qty,
        available_qty_kg: qty,
        asking_price_per_kg: price,
        union_id: unionIdValue,
        collection_point_id: form.collection_point_id.trim() || null,
        harvest_date: form.harvest_date.trim() || null,
        available_from: normalizeOptionalDatetime(form.available_from),
        expires_at: normalizeOptionalDatetime(form.expires_at),
      };

      const createdListing = await farmerApi.createListing(listingPayload);
      const activeItem = mapListingResponseToActiveItem(
        createdListing,
        resolvedCropMeta,
      );

      onCreated(activeItem);
      onOpenChange(false);
    } catch (err) {
      setError(getApiErrorMessage(err, t("Failed to create listing.")));
    } finally {
      setSubmitting(false);
      setSubmitStepLabel("");
    }
  }

  const seasonText = selectedCrop
    ? formatSeasonRange(
        selectedCrop.season_start_month,
        selectedCrop.season_end_month,
        monthLang,
      )
    : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          setDropdownOpen(false);
          setError("");
        }
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("Create New Listing")}</DialogTitle>
          <DialogDescription>
            {t(
              "Type to search existing crops. If your crop is not listed yet, it will be added first before creating the listing.",
            )}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="relative">
            <label
              htmlFor="crop-search-input"
              className="block text-sm font-medium"
            >
              {t("Crop (Search by starting letter)")}
            </label>
            <div className="relative mt-1">
              <input
                id="crop-search-input"
                type="text"
                autoComplete="off"
                value={cropSearch}
                onFocus={() => setDropdownOpen(true)}
                onChange={(e) => handleCropInputChange(e.target.value)}
                placeholder={
                  loadingCrops
                    ? t("Loading crops...")
                    : t("Type e.g. 'a' or 'আ' to filter crops...")
                }
                className={`${field} pr-9`}
              />
              <button
                type="button"
                aria-label={t("Toggle crop suggestions")}
                onClick={() => setDropdownOpen((prev) => !prev)}
                className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground"
              >
                <ChevronDown className="size-4" />
              </button>
            </div>

            {dropdownOpen && (
              <div
                role="listbox"
                aria-label={t("Crop suggestions")}
                className="mt-1 max-h-52 overflow-y-auto rounded-lg border bg-popover p-1 shadow-md"
              >
                {loadingCrops ? (
                  <p className="px-3 py-2 text-xs text-muted-foreground">
                    {t("Loading crops...")}
                  </p>
                ) : filteredCrops.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-muted-foreground">
                    {t(
                      "No matching crop found. A new crop entry will be created.",
                    )}
                  </p>
                ) : (
                  filteredCrops.map((crop) => {
                    const isSelected = form.crop_id === crop.crop_id;
                    const cropSeason = formatSeasonRange(
                      crop.season_start_month,
                      crop.season_end_month,
                      monthLang,
                    );

                    return (
                      <button
                        key={crop.crop_id}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => handleSelectCrop(crop)}
                        className={`flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm transition ${
                          isSelected
                            ? "bg-primary/10 font-medium text-primary"
                            : "hover:bg-accent"
                        }`}
                      >
                        <div>
                          <span>
                            {cropDisplayName(crop)}{" "}
                            <span className="text-xs text-muted-foreground">
                              ({language === "bn" ? crop.name_en : crop.name_bn})
                            </span>
                          </span>
                          <div className="text-[11px] text-muted-foreground">
                            {crop.category ? t(crop.category) : ""}
                            {cropSeason ? ` · ${t("Season")}: ${cropSeason}` : ""}
                            {crop.default_unit
                              ? ` · ${t("Unit")}: ${t(crop.default_unit)}`
                              : ""}
                          </div>
                        </div>
                        {isSelected && <Check className="size-4 shrink-0" />}
                      </button>
                    );
                  })
                )}
              </div>
            )}

            {selectedCrop && (
              <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                <strong className="text-foreground">
                  {cropDisplayName(selectedCrop)} (
                  {language === "bn"
                    ? selectedCrop.name_en
                    : selectedCrop.name_bn}
                  )
                </strong>
                {selectedCrop.category && (
                  <span>· {t(selectedCrop.category)}</span>
                )}
                {seasonText && (
                  <span>
                    · {t("Season")}: <strong>{seasonText}</strong>
                  </span>
                )}
                {selectedCrop.perishability_days !== null && (
                  <span>
                    · {t("Shelf life")}: {selectedCrop.perishability_days}{" "}
                    {t("days")}
                  </span>
                )}
              </div>
            )}
          </div>

          {isNewCropMode && (
            <div className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                <Sparkles className="size-3.5" />
                <span>
                  {t(
                    "New crop detected — it will be added to crops first, then listed.",
                  )}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="block text-xs font-medium">
                  {t("English Name")}
                  <input
                    value={form.custom_crop_name_en}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        custom_crop_name_en: e.target.value,
                      }))
                    }
                    placeholder={t("e.g. Bottle Gourd")}
                    className={`${field} mt-1`}
                  />
                </label>

                <label className="block text-xs font-medium">
                  {t("Bangla Name")}
                  <input
                    value={form.custom_crop_name_bn}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        custom_crop_name_bn: e.target.value,
                      }))
                    }
                    placeholder={t("e.g. লাউ")}
                    className={`${field} mt-1`}
                  />
                </label>

                <label className="block text-xs font-medium">
                  {t("Category")}
                  <select
                    value={newCropCategory}
                    onChange={(e) => setNewCropCategory(e.target.value)}
                    className={`${field} mt-1`}
                  >
                    <option value="Vegetable">{t("Vegetable")}</option>
                    <option value="Grain">{t("Grain")}</option>
                    <option value="Fruit">{t("Fruit")}</option>
                    <option value="Spice">{t("Spice")}</option>
                    <option value="Other">{t("Other")}</option>
                  </select>
                </label>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block text-sm font-medium">
              {t("Quantity (kg)")}
              <input
                required
                type="number"
                min="0.01"
                step="any"
                value={form.quantity_kg}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, quantity_kg: e.target.value }))
                }
                placeholder={t("e.g. 250")}
                className={`${field} mt-1`}
              />
            </label>

            <label className="block text-sm font-medium">
              {t("Asking Price (৳ / kg)")}
              <input
                required
                type="number"
                min="0.01"
                step="any"
                value={form.asking_price_per_kg}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    asking_price_per_kg: e.target.value,
                  }))
                }
                placeholder={t("e.g. 45")}
                className={`${field} mt-1`}
              />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <label className="block text-xs font-medium">
              {t("Harvest Date")}
              <input
                type="date"
                value={form.harvest_date}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, harvest_date: e.target.value }))
                }
                className={`${field} mt-1`}
              />
            </label>

            <label className="block text-xs font-medium">
              {t("Available From")}
              <input
                type="datetime-local"
                value={form.available_from}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    available_from: e.target.value,
                  }))
                }
                className={`${field} mt-1`}
              />
            </label>

            <label className="block text-xs font-medium">
              {t("Expires At")}
              <input
                type="datetime-local"
                value={form.expires_at}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, expires_at: e.target.value }))
                }
                className={`${field} mt-1`}
              />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block text-xs font-medium">
              {t("Union ID (Optional)")}
              <input
                type="number"
                min={1}
                step={1}
                value={form.union_id}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    union_id: e.target.value === "" ? "" : Number(e.target.value),
                  }))
                }
                placeholder={t("e.g. 12")}
                className={`${field} mt-1`}
              />
            </label>

            <label className="block text-xs font-medium">
              {t("Collection Point ID (Optional UUID)")}
              <input
                type="text"
                value={form.collection_point_id}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    collection_point_id: e.target.value,
                  }))
                }
                placeholder={t("UUID")}
                className={`${field} mt-1`}
              />
            </label>
          </div>

          {error && (
            <p role="alert" className="text-xs font-medium text-destructive">
              {error}
            </p>
          )}

          {submitting && submitStepLabel && (
            <p className="text-xs text-muted-foreground">{submitStepLabel}</p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? (
                <Loader2 className="animate-spin" />
              ) : (
                <Plus />
              )}
              {submitting ? t("Saving...") : t("Create Listing")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}