import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  ImagePlus,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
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
import { groupDealsApi, type NearbyScope } from "../../../api/groupBuyApi";
import type {
  CreateListingFormState,
  CreateListingRequest,
  Crop,
  CropCategory,
  FarmerListing,
  ListingPhoto,
  SellingUnit,
  UploadPolicy,
} from "../../../types/farmer";
import type { ActiveListingItem } from "../../../types/types";
import type {
  GroupSellFormState,
  GroupSellOut,
  NearMemberOut,
  PickupMode,
} from "../../../types/groupDeals";

interface CreateListingModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultDistrictId?: number | null;
  defaultUnionId?: number | null;
  onCreated: (listing: ActiveListingItem) => void;
}

type SellModeTab = "sole" | "group";
type ModalStep = "details" | "group_setup" | "photos";

function createInitialListingForm(): CreateListingFormState {
  return {
    crop_id: "",
    custom_crop_name_en: "",
    custom_crop_name_bn: "",
    selling_unit: "kg",
    description: "",
    quantity_kg: "",
    asking_price_per_kg: "",
    harvest_date: "",
    available_from: "",
    expires_at: "",
  };
}

function createInitialGroupForm(defaultPrice = ""): GroupSellFormState {
  return {
    min_price: defaultPrice,
    max_qty: "",
    pickup_mode: "hub_pickup",
    pickup_location: "",
    offered_min_price: defaultPrice,
    pickup_note: "",
  };
}

export function CreateListingModal({
  open,
  onOpenChange,
  onCreated,
}: CreateListingModalProps) {
  const { t, language } = useLanguage();
  const monthLang: "en" | "bn" = language === "bn" ? "bn" : "en";

  const [sellTab, setSellTab] = useState<SellModeTab>("sole");
  const [step, setStep] = useState<ModalStep>("details");

  const [createdListing, setCreatedListing] = useState<FarmerListing | null>(null);
  const [createdGroupSell, setCreatedGroupSell] = useState<GroupSellOut | null>(null);
  const [resolvedCropMeta, setResolvedCropMeta] = useState<Pick<
    Crop,
    "name_en" | "name_bn"
  > | null>(null);

  const [crops, setCrops] = useState<Crop[]>([]);
  const [loadingCrops, setLoadingCrops] = useState(false);
  const [cropSearch, setCropSearch] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [showAddCropBox, setShowAddCropBox] = useState(false);

  const [form, setForm] = useState<CreateListingFormState>(() =>
    createInitialListingForm(),
  );
  const [newCropCategory, setNewCropCategory] = useState<CropCategory>("Vegetable");

  const [submitting, setSubmitting] = useState(false);
  const [submitStepLabel, setSubmitStepLabel] = useState("");
  const [error, setError] = useState("");

  // Group Sell & Nearby Farmers state
  const [groupForm, setGroupForm] = useState<GroupSellFormState>(() =>
    createInitialGroupForm(),
  );
  const [nearbyScope, setNearbyScope] = useState<NearbyScope>("upazila");
  const [nearbyFarmers, setNearbyFarmers] = useState<NearMemberOut[]>([]);
  const [loadingNearby, setLoadingNearby] = useState(false);
  const [selectedFarmerIds, setSelectedFarmerIds] = useState<string[]>([]);
  const [memberCommittedQty, setMemberCommittedQty] = useState<
    Record<string, string>
  >({});
  const [submittingGroup, setSubmittingGroup] = useState(false);
  const [groupError, setGroupError] = useState("");

  // Photos step state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [policy, setPolicy] = useState<UploadPolicy | null>(null);
  const [photos, setPhotos] = useState<ListingPhoto[]>([]);
  const [loadingPhotos, setLoadingPhotos] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [busyPhotoId, setBusyPhotoId] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState("");

  useEffect(() => {
    if (!open) return;

    let active = true;
    const controller = new AbortController();

    setSellTab("sole");
    setStep("details");
    setCreatedListing(null);
    setCreatedGroupSell(null);
    setResolvedCropMeta(null);
    setLoadingCrops(true);
    setError("");
    setGroupError("");
    setPhotoError("");
    setPhotos([]);
    setPolicy(null);
    setForm(createInitialListingForm());
    setGroupForm(createInitialGroupForm());
    setSelectedFarmerIds([]);
    setMemberCommittedQty({});
    setCropSearch("");
    setShowAddCropBox(false);

    farmerApi
      .listCrops(undefined, controller.signal)
      .then((data) => {
        if (!active) return;
        setCrops(data);
      })
      .catch((err) => {
        if (!active || controller.signal.aborted) return;
        setError(getApiErrorMessage(err, "Failed to load crops list."));
      })
      .finally(() => {
        if (active) setLoadingCrops(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [open]);

  async function loadNearbyFarmers(scope: NearbyScope) {
    setLoadingNearby(true);
    setGroupError("");
    try {
      const members = await groupDealsApi.getNearMembers(scope);
      const farmersOnly = members.filter(
        (m) => (m.role ?? "").toLowerCase() === "farmer",
      );
      setNearbyFarmers(farmersOnly);
    } catch (err) {
      setGroupError(
        getApiErrorMessage(err, t("Failed to load nearby farmers.")),
      );
    } finally {
      setLoadingNearby(false);
    }
  }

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

  const shouldShowNewCropFields =
    showAddCropBox ||
    (form.crop_id === "" &&
      cropSearch.trim().length > 0 &&
      exactMatchCrop === null);

  function handleSelectCrop(crop: Crop) {
    const unit: SellingUnit = crop.default_unit === "piece" ? "piece" : "kg";
    setForm((prev) => ({
      ...prev,
      crop_id: crop.crop_id,
      custom_crop_name_en: crop.name_en,
      custom_crop_name_bn: crop.name_bn,
      selling_unit: unit,
    }));
    setCropSearch(`${crop.name_bn} (${crop.name_en})`);
    setShowAddCropBox(false);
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
      setShowAddCropBox(false);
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

  async function enterPhotoStep(listingId: string) {
    setStep("photos");
    setLoadingPhotos(true);
    setPhotoError("");
    try {
      const [policyData, photoListData] = await Promise.all([
        farmerApi.getPhotoUploadPolicy(listingId),
        farmerApi.listListingPhotos(listingId),
      ]);
      setPolicy(policyData);
      setPhotos(photoListData.items);
    } catch (err) {
      setPhotoError(
        getApiErrorMessage(
          err,
          t("Listing created, but failed to load photo upload options."),
        ),
      );
    } finally {
      setLoadingPhotos(false);
    }
  }

  async function handleCreateListingSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");

    const qty = Number(form.quantity_kg);
    const price = Number(form.asking_price_per_kg);
    const unitLabel = form.selling_unit === "piece" ? t("piece") : t("kg");

    if (!Number.isFinite(qty) || qty <= 0) {
      setError(
        `${t("Please enter a valid quantity")} (${unitLabel}) ${t("greater than 0.")}`,
      );
      return;
    }

    if (!Number.isFinite(price) || price <= 0) {
      setError(
        `${t("Please enter a valid asking price per")} ${unitLabel} ${t("greater than 0.")}`,
      );
      return;
    }

    setSubmitting(true);

    try {
      let resolvedCropId: number;
      let cropMeta: Pick<Crop, "name_en" | "name_bn"> | null = null;

      if (typeof form.crop_id === "number") {
        resolvedCropId = form.crop_id;
        cropMeta = selectedCrop
          ? { name_en: selectedCrop.name_en, name_bn: selectedCrop.name_bn }
          : null;
      } else if (exactMatchCrop) {
        resolvedCropId = exactMatchCrop.crop_id;
        cropMeta = {
          name_en: exactMatchCrop.name_en,
          name_bn: exactMatchCrop.name_bn,
        };
      } else {
        const nameEn = form.custom_crop_name_en.trim() || cropSearch.trim();
        const nameBn = form.custom_crop_name_bn.trim() || nameEn;

        if (!nameEn) {
          setError(t("Please select an existing crop or enter a new crop name."));
          setSubmitting(false);
          return;
        }

        setSubmitStepLabel(t("Adding new crop to catalog..."));
        const createdCrop = await farmerApi.createCrop({
          name_en: nameEn,
          name_bn: nameBn,
          category: newCropCategory,
          default_unit: form.selling_unit,
        });

        setCrops((prev) => [...prev, createdCrop]);
        resolvedCropId = createdCrop.crop_id;
        cropMeta = {
          name_en: createdCrop.name_en,
          name_bn: createdCrop.name_bn,
        };
      }

      setSubmitStepLabel(t("Publishing listing..."));
      const cleanedDescription = form.description.trim();
      const listingPayload: CreateListingRequest = {
        crop_id: resolvedCropId,
        selling_unit: form.selling_unit,
        description: cleanedDescription ? cleanedDescription : null,
        quantity_kg: qty,
        available_qty_kg: qty,
        asking_price_per_kg: price,
        harvest_date: form.harvest_date.trim() || null,
        available_from: normalizeOptionalDatetime(form.available_from),
        expires_at: normalizeOptionalDatetime(form.expires_at),
      };

      const created = await farmerApi.createListing(listingPayload);
      setCreatedListing(created);
      setResolvedCropMeta(cropMeta);

      if (sellTab === "group") {
        setGroupForm(createInitialGroupForm(form.asking_price_per_kg));
        setStep("group_setup");
        void loadNearbyFarmers(nearbyScope);
      } else {
        await enterPhotoStep(created.listing_id);
      }
    } catch (err) {
      setError(getApiErrorMessage(err, t("Failed to create listing.")));
    } finally {
      setSubmitting(false);
      setSubmitStepLabel("");
    }
  }

  function toggleFarmerSelection(farmerId: string) {
    setSelectedFarmerIds((prev) => {
      if (prev.includes(farmerId)) {
        return prev.filter((id) => id !== farmerId);
      }
      setMemberCommittedQty((qPrev) => ({
        ...qPrev,
        [farmerId]: qPrev[farmerId] ?? "",
      }));
      return [...prev, farmerId];
    });
  }

  async function handleCreateGroupSellSubmit(e: FormEvent) {
    e.preventDefault();
    if (!createdListing) return;
    setGroupError("");

    const minPrice = Number(groupForm.min_price);
    if (!Number.isFinite(minPrice) || minPrice < 0) {
      setGroupError(t("Please enter a valid minimum price (0 or higher)."));
      return;
    }

    let maxQtyValue: number | null = null;
    const maxQty = String(groupForm.max_qty ?? "").trim();

    if (maxQty !== "") {
      const parsedMaxQty = Number(maxQty);

      if (!Number.isFinite(parsedMaxQty) || parsedMaxQty <= 0) {
        setGroupError(t("Maximum group quantity must be greater than 0."));
        return;
      }

      maxQtyValue = parsedMaxQty;
    }

    const sharedOfferedMinPrice = Number(groupForm.offered_min_price);
    if (selectedFarmerIds.length > 0) {
      if (!Number.isFinite(sharedOfferedMinPrice) || sharedOfferedMinPrice < 0) {
        setGroupError(
          t("Please enter a valid offered minimum price for invited farmers."),
        );
        return;
      }

      for (const farmerId of selectedFarmerIds) {
        const rawQty = memberCommittedQty[farmerId] ?? "";
        const qtyVal = Number(rawQty);
        if (!rawQty.trim() || !Number.isFinite(qtyVal) || qtyVal <= 0) {
          const farmer = nearbyFarmers.find((f) => f.user_id === farmerId);
          const label = farmer?.full_name || farmer?.phone_number || t("farmer");
          setGroupError(
            `${t("Please enter requested quantity for")} ${label}.`,
          );
          return;
        }
      }
    }

    setSubmittingGroup(true);
    try {
      const group = await groupDealsApi.createGroupSell({
        listing_id: createdListing.listing_id,
        min_price: minPrice,
        max_qty: maxQtyValue,
        pickup_mode: groupForm.pickup_mode,
        pickup_location: groupForm.pickup_location.trim() || null,
      });
      setCreatedGroupSell(group);

      const cleanNote = groupForm.pickup_note.trim() || null;
      for (const farmerId of selectedFarmerIds) {
        const farmer = nearbyFarmers.find((f) => f.user_id === farmerId);
        const qtyVal = Number(memberCommittedQty[farmerId]);
        await groupDealsApi.inviteToGroupSell(group.group_id, {
          farmer_id: farmerId,
          phone_number: farmer?.phone_number ?? null,
          committed_qty_kg: qtyVal,
          offered_min_price: sharedOfferedMinPrice,
          pickup_note: cleanNote,
        });
      }

      await enterPhotoStep(createdListing.listing_id);
    } catch (err) {
      setGroupError(
        getApiErrorMessage(err, t("Failed to create group sell.")),
      );
    } finally {
      setSubmittingGroup(false);
    }
  }

  async function handleFileChange(files: FileList | null) {
    if (!files || files.length === 0 || !createdListing) return;
    setPhotoError("");

    const remainingSlots = policy?.remaining ?? Math.max(0, 6 - photos.length);
    const maxBytes = policy?.max_bytes ?? 5 * 1024 * 1024;
    const acceptedTypes = policy?.accepted_types ?? [
      "image/jpeg",
      "image/png",
      "image/webp",
    ];

    const selectedFiles = Array.from(files).slice(0, remainingSlots);
    if (selectedFiles.length === 0) {
      setPhotoError(t("Maximum photo limit reached for this listing."));
      return;
    }

    setUploadingPhoto(true);
    try {
      let latestList = photos;
      for (const file of selectedFiles) {
        if (
          acceptedTypes.length > 0 &&
          file.type &&
          !acceptedTypes.includes(file.type)
        ) {
          setPhotoError(
            `${file.name}: ${t("unsupported file type.")}`,
          );
          continue;
        }
        if (file.size > maxBytes) {
          setPhotoError(
            `${file.name}: ${t("file exceeds maximum allowed size.")}`,
          );
          continue;
        }

        const res = await farmerApi.uploadListingPhoto(
          createdListing.listing_id,
          file,
        );
        latestList = res.items;
        setPhotos(res.items);
        setPolicy((prev) =>
          prev
            ? {
                ...prev,
                remaining: res.remaining,
                can_upload: res.remaining > 0 && prev.enabled,
              }
            : prev,
        );
      }

      setCreatedListing((prev) =>
        prev
          ? {
              ...prev,
              photos: latestList,
              photo_url: latestList[0]?.url ?? null,
            }
          : prev,
      );
    } catch (err) {
      setPhotoError(getApiErrorMessage(err, t("Failed to upload photo.")));
    } finally {
      setUploadingPhoto(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  }

  async function handleDeletePhoto(mediaId: string) {
    if (!createdListing) return;
    setPhotoError("");
    setBusyPhotoId(mediaId);
    try {
      const res = await farmerApi.deleteListingPhoto(
        createdListing.listing_id,
        mediaId,
      );
      setPhotos(res.items);
      setPolicy((prev) =>
        prev
          ? {
              ...prev,
              remaining: res.remaining,
              can_upload: res.remaining > 0 && prev.enabled,
            }
          : prev,
      );
      setCreatedListing((prev) =>
        prev
          ? {
              ...prev,
              photos: res.items,
              photo_url: res.items[0]?.url ?? null,
            }
          : prev,
      );
    } catch (err) {
      setPhotoError(getApiErrorMessage(err, t("Failed to remove photo.")));
    } finally {
      setBusyPhotoId(null);
    }
  }

  async function handleSetCover(index: number) {
    if (!createdListing || index <= 0 || index >= photos.length) return;
    setPhotoError("");
    const reordered = [...photos];
    const [picked] = reordered.splice(index, 1);
    reordered.unshift(picked);

    const mediaIds = reordered.map((p) => p.media_id);
    setBusyPhotoId(picked.media_id);
    try {
      const res = await farmerApi.reorderListingPhotos(
        createdListing.listing_id,
        mediaIds,
      );
      setPhotos(res.items);
      setCreatedListing((prev) =>
        prev
          ? {
              ...prev,
              photos: res.items,
              photo_url: res.items[0]?.url ?? null,
            }
          : prev,
      );
    } catch (err) {
      setPhotoError(getApiErrorMessage(err, t("Failed to reorder photos.")));
    } finally {
      setBusyPhotoId(null);
    }
  }

  function finishAndClose() {
    if (createdListing) {
      const finalListing: FarmerListing = {
        ...createdListing,
        photos,
        photo_url: photos[0]?.url ?? createdListing.photo_url ?? null,
      };
      const mapped = mapListingResponseToActiveItem(finalListing, resolvedCropMeta);
      onCreated({
        ...mapped,
        crop_name_en: mapped.crop_name_en ?? mapped.crop?.name_en ?? "",
        crop_name_bn: mapped.crop_name_bn ?? mapped.crop?.name_bn ?? "",
      } as ActiveListingItem);
    }
    onOpenChange(false);
  }

  const seasonText = selectedCrop
    ? formatSeasonRange(
        selectedCrop.season_start_month,
        selectedCrop.season_end_month,
        monthLang,
      )
    : null;

  const unitLabel = form.selling_unit === "piece" ? t("piece") : t("kg");
  const canUploadMore =
    Boolean(createdListing) &&
    !loadingPhotos &&
    !uploadingPhoto &&
    (policy
      ? policy.enabled && policy.can_upload && policy.remaining > 0
      : photos.length < 6);

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          if (step !== "details" && createdListing) {
            finishAndClose();
            return;
          }
          setDropdownOpen(false);
          setError("");
        }
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {step === "details"
              ? t("Create New Listing")
              : step === "group_setup"
                ? t("Set Up Group Sell")
                : t("Add Listing Photos")}
          </DialogTitle>
          <DialogDescription>
            {step === "details"
              ? t(
                  "Choose Sole Sell or Group Sell, select a crop, and enter your listing details.",
                )
              : step === "group_setup"
                ? t(
                    "Listing created. Configure group sell terms and invite nearby farmers.",
                  )
                : t(
                    "Upload crop photos now or skip to finish.",
                  )}
          </DialogDescription>
        </DialogHeader>

        {step === "details" && (
          <>
            {/* Sole Sell vs Group Sell Tabs */}
            <div
              role="tablist"
              aria-label={t("Selling mode")}
              className="grid grid-cols-2 gap-1.5 rounded-lg border bg-muted/50 p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={sellTab === "sole"}
                onClick={() => setSellTab("sole")}
                className={`flex items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold transition ${
                  sellTab === "sole"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {t("Sole Sell")}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sellTab === "group"}
                onClick={() => setSellTab("group")}
                className={`flex items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold transition ${
                  sellTab === "group"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Users className="size-3.5" />
                {t("Group Sell")}
              </button>
            </div>

            <form onSubmit={handleCreateListingSubmit} className="space-y-4">
              {/* Searchable Crop Dropdown + Add New Crop */}
              <div className="relative">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="crop-search-input"
                    className="block text-sm font-medium"
                  >
                    {t("Crop")}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddCropBox((prev) => !prev);
                      setDropdownOpen(false);
                      setForm((prev) => ({
                        ...prev,
                        crop_id: "",
                        custom_crop_name_en:
                          prev.custom_crop_name_en || cropSearch.trim(),
                      }));
                    }}
                    className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                  >
                    <Plus className="size-3.5" />
                    {t("Add new crop")}
                  </button>
                </div>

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
                        : t(
                            "Search existing crops (EN / BN) or type a new crop name...",
                          )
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
                      <div className="space-y-1.5 px-3 py-2 text-xs">
                        <p className="text-muted-foreground">
                          {t("No matching crop found.")}
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setShowAddCropBox(true);
                            setDropdownOpen(false);
                            setForm((prev) => ({
                              ...prev,
                              crop_id: "",
                              custom_crop_name_en: cropSearch.trim(),
                            }));
                          }}
                          className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                        >
                          <Plus className="size-3.5" />
                          {t("Add as a new crop")}
                        </button>
                      </div>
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
                                {crop.name_bn}{" "}
                                <span className="text-xs text-muted-foreground">
                                  ({crop.name_en})
                                </span>
                              </span>
                              <div className="text-[11px] text-muted-foreground">
                                {crop.category ? `${crop.category}` : ""}
                                {cropSeason
                                  ? ` · ${t("Season")}: ${cropSeason}`
                                  : ""}
                                {crop.default_unit
                                  ? ` · ${t("Unit")}: ${crop.default_unit}`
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
                      {selectedCrop.name_bn} ({selectedCrop.name_en})
                    </strong>
                    {selectedCrop.category && (
                      <span>· {selectedCrop.category}</span>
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

              {shouldShowNewCropFields && (
                <div className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-3.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                    <Sparkles className="size-3.5" />
                    <span>
                      {t(
                        "New crop — it will be added to crops first, then used for this listing.",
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
                        placeholder="e.g. Bottle Gourd"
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
                        placeholder="যেমন: লাউ"
                        className={`${field} mt-1`}
                      />
                    </label>

                    <label className="block text-xs font-medium">
                      {t("Category")}
                      <select
                        value={newCropCategory}
                        onChange={(e) =>
                          setNewCropCategory(e.target.value as CropCategory)
                        }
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

              {/* Selling Unit, Quantity & Asking Price */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <label className="block text-sm font-medium">
                  {t("Selling Unit")}
                  <select
                    value={form.selling_unit}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        selling_unit: e.target.value as SellingUnit,
                      }))
                    }
                    className={`${field} mt-1`}
                  >
                    <option value="kg">{t("Kilogram (kg)")}</option>
                    <option value="piece">{t("Piece (piece)")}</option>
                  </select>
                </label>

                <label className="block text-sm font-medium">
                  {`${t("Quantity")} (${unitLabel})`}
                  <input
                    required
                    type="number"
                    min="0.01"
                    step={form.selling_unit === "piece" ? "1" : "any"}
                    value={form.quantity_kg}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        quantity_kg: e.target.value,
                      }))
                    }
                    placeholder={
                      form.selling_unit === "piece" ? "e.g. 100" : "e.g. 250"
                    }
                    className={`${field} mt-1`}
                  />
                </label>

                <label className="block text-sm font-medium">
                  {`${t("Asking Price")} (৳ / ${unitLabel})`}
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
                    placeholder="e.g. 45"
                    className={`${field} mt-1`}
                  />
                </label>
              </div>

              {/* Optional Description */}
              <label className="block text-sm font-medium">
                {t("Description (Optional)")}
                <textarea
                  rows={2}
                  maxLength={2000}
                  value={form.description}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, description: e.target.value }))
                  }
                  placeholder={t("Quality notes, freshness, packaging details...")}
                  className={`${field} mt-1`}
                />
              </label>

              {/* Dates */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <label className="block text-xs font-medium">
                  {t("Harvest Date")}
                  <input
                    type="date"
                    value={form.harvest_date}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        harvest_date: e.target.value,
                      }))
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
                      setForm((prev) => ({
                        ...prev,
                        expires_at: e.target.value,
                      }))
                    }
                    className={`${field} mt-1`}
                  />
                </label>
              </div>

              {error && (
                <p
                  role="alert"
                  className="text-xs font-medium text-destructive"
                >
                  {error}
                </p>
              )}

              {submitting && submitStepLabel && (
                <p className="text-xs text-muted-foreground">
                  {submitStepLabel}
                </p>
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
                  {submitting ? <Loader2 className="animate-spin" /> : <Plus />}
                  {submitting
                    ? t("Creating...")
                    : sellTab === "group"
                      ? t("Create Listing & Continue")
                      : t("Create & Add Photos")}
                </Button>
              </div>
            </form>
          </>
        )}

        {step === "group_setup" && (
          /* Step 2 (Group Sell): Group Sell Terms + Invite Nearby Farmers */
          <form onSubmit={handleCreateGroupSellSubmit} className="space-y-4">
            <div className="rounded-lg border bg-muted/40 p-3 text-xs">
              <div className="font-semibold text-foreground">
                {resolvedCropMeta
                  ? `${resolvedCropMeta.name_bn} (${resolvedCropMeta.name_en})`
                  : t("Listing Created")}
              </div>
              <div className="mt-0.5 text-muted-foreground">
                {form.quantity_kg} {unitLabel} · ৳{form.asking_price_per_kg} /{" "}
                {unitLabel}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-xs font-medium">
                {`${t("Minimum Price")} (৳ / ${unitLabel})`}
                <input
                  required
                  type="number"
                  min="0"
                  step="0.01"
                  value={groupForm.min_price}
                  onChange={(e) =>
                    setGroupForm((prev) => ({
                      ...prev,
                      min_price: e.target.value,
                    }))
                  }
                  className={`${field} mt-1`}
                />
              </label>

              <label className="block text-xs font-medium">
                {`${t("Max Group Quantity")} (${unitLabel}, ${t("Optional")})`}
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={groupForm.max_qty}
                  onChange={(e) =>
                    setGroupForm((prev) => ({
                      ...prev,
                      max_qty: e.target.value,
                    }))
                  }
                  placeholder={t("e.g. 500")}
                  className={`${field} mt-1`}
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-xs font-medium">
                {t("Pickup Mode")}
                <select
                  value={groupForm.pickup_mode}
                  onChange={(e) =>
                    setGroupForm((prev) => ({
                      ...prev,
                      pickup_mode: e.target.value as PickupMode,
                    }))
                  }
                  className={`${field} mt-1`}
                >
                  <option value="hub_pickup">{t("Hub Pickup")}</option>
                  <option value="shared_transport">
                    {t("Shared Transport")}
                  </option>
                  <option value="seller_pickup">{t("Seller Pickup")}</option>
                </select>
              </label>

              <label className="block text-xs font-medium">
                {t("Pickup Location (Optional)")}
                <input
                  type="text"
                  value={groupForm.pickup_location}
                  onChange={(e) =>
                    setGroupForm((prev) => ({
                      ...prev,
                      pickup_location: e.target.value,
                    }))
                  }
                  placeholder={t("Hub or market name...")}
                  className={`${field} mt-1`}
                />
              </label>
            </div>

            {/* Nearby Farmers Selector */}
            <div className="space-y-2.5 rounded-lg border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                  <UserPlus className="size-3.5 text-primary" />
                  {t("Invite Nearby Farmers (Optional)")}
                </span>

                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setNearbyScope("upazila");
                      void loadNearbyFarmers("upazila");
                    }}
                    className={`rounded px-2 py-1 text-[11px] font-medium ${
                      nearbyScope === "upazila"
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {t("Upazila")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNearbyScope("district");
                      void loadNearbyFarmers("district");
                    }}
                    className={`rounded px-2 py-1 text-[11px] font-medium ${
                      nearbyScope === "district"
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {t("District")}
                  </button>
                </div>
              </div>

              {selectedFarmerIds.length > 0 && (
                <div className="grid grid-cols-1 gap-3 rounded-md bg-muted/40 p-2.5 sm:grid-cols-2">
                  <label className="block text-xs font-medium">
                    {`${t("Offered Min Price")} (৳ / ${unitLabel}, ${t("Same for all")})`}
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={groupForm.offered_min_price}
                      onChange={(e) =>
                        setGroupForm((prev) => ({
                          ...prev,
                          offered_min_price: e.target.value,
                        }))
                      }
                      className={`${field} mt-1`}
                    />
                  </label>

                  <label className="block text-xs font-medium">
                    {t("Pickup Note (Optional)")}
                    <input
                      type="text"
                      value={groupForm.pickup_note}
                      onChange={(e) =>
                        setGroupForm((prev) => ({
                          ...prev,
                          pickup_note: e.target.value,
                        }))
                      }
                      placeholder={t("e.g. Morning delivery at hub")}
                      className={`${field} mt-1`}
                    />
                  </label>
                </div>
              )}

              {loadingNearby ? (
                <div className="flex items-center gap-2 py-3 text-xs text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin" />
                  <span>{t("Loading nearby farmers...")}</span>
                </div>
              ) : nearbyFarmers.length === 0 ? (
                <p className="py-2 text-xs text-muted-foreground">
                  {t("No nearby farmers found in this area.")}
                </p>
              ) : (
                <div className="max-h-48 space-y-1.5 overflow-y-auto">
                  {nearbyFarmers.map((farmer) => {
                    const checked = selectedFarmerIds.includes(farmer.user_id);
                    return (
                      <div
                        key={farmer.user_id}
                        className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-xs ${
                          checked ? "border-primary/50 bg-primary/5" : ""
                        }`}
                      >
                        <label className="flex cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleFarmerSelection(farmer.user_id)}
                            className="size-3.5 accent-primary"
                          />
                          <div>
                            <div className="font-medium text-foreground">
                              {farmer.full_name || t("Farmer")}
                            </div>
                            {farmer.phone_number && (
                              <div className="text-[11px] text-muted-foreground">
                                {farmer.phone_number}
                              </div>
                            )}
                          </div>
                        </label>

                        {checked && (
                          <label className="flex items-center gap-1.5 text-[11px] font-medium">
                            <span>{`${t("Ask Qty")} (${unitLabel}):`}</span>
                            <input
                              type="number"
                              min="0.01"
                              step="0.01"
                              required
                              value={memberCommittedQty[farmer.user_id] ?? ""}
                              onChange={(e) =>
                                setMemberCommittedQty((prev) => ({
                                  ...prev,
                                  [farmer.user_id]: e.target.value,
                                }))
                              }
                              placeholder="20"
                              className={`${field} h-7 w-20 px-2 py-1 text-xs`}
                            />
                          </label>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {groupError && (
              <p
                role="alert"
                className="text-xs font-medium text-destructive"
              >
                {groupError}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={submittingGroup}
                onClick={() => {
                  if (createdListing) {
                    void enterPhotoStep(createdListing.listing_id);
                  }
                }}
              >
                {t("Skip Group & Add Photos")}
              </Button>
              <Button type="submit" disabled={submittingGroup}>
                {submittingGroup && <Loader2 className="animate-spin" />}
                {submittingGroup
                  ? t("Saving Group...")
                  : t("Create Group & Add Photos")}
              </Button>
            </div>
          </form>
        )}

        {step === "photos" && (
          /* Final Step: Upload Photos */
          <div className="space-y-4">
            <div className="rounded-lg border bg-muted/40 p-3 text-xs">
              <div className="font-semibold text-foreground">
                {resolvedCropMeta
                  ? `${resolvedCropMeta.name_bn} (${resolvedCropMeta.name_en})`
                  : t("Listing Created")}
              </div>
              <div className="mt-0.5 text-muted-foreground">
                {form.quantity_kg} {unitLabel} · ৳{form.asking_price_per_kg} /{" "}
                {unitLabel}
                {createdGroupSell ? ` · ${t("Group Sell Active")}` : ""}
                {policy
                  ? ` · ${t("Photos remaining")}: ${policy.remaining}/${policy.max_photos}`
                  : ""}
              </div>
            </div>

            {loadingPhotos ? (
              <div className="flex items-center gap-2 py-6 text-xs text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                <span>{t("Checking upload policy...")}</span>
              </div>
            ) : policy && !policy.enabled ? (
              <p className="rounded-lg border p-3 text-xs text-muted-foreground">
                {policy.reason || t("Photo upload is currently unavailable.")}
              </p>
            ) : (
              <div className="space-y-3">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={(
                    policy?.accepted_types ?? [
                      "image/jpeg",
                      "image/png",
                      "image/webp",
                    ]
                  ).join(",")}
                  multiple
                  onChange={(e) => void handleFileChange(e.target.files)}
                  className="hidden"
                />

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed p-4">
                  <div className="space-y-0.5 text-xs">
                    <p className="font-medium text-foreground">
                      {t("Upload crop photos (JPEG, PNG, WebP)")}
                    </p>
                    <p className="text-muted-foreground">
                      {t("Max size")}:{" "}
                      {(
                        (policy?.max_bytes ?? 5 * 1024 * 1024) /
                        (1024 * 1024)
                      ).toFixed(0)}{" "}
                      MB · {t("First photo is used as the cover.")}
                    </p>
                    {policy && !policy.can_upload && policy.reason && (
                      <p className="text-amber-600">{policy.reason}</p>
                    )}
                  </div>

                  <Button
                    type="button"
                    variant="secondary"
                    disabled={!canUploadMore}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {uploadingPhoto ? (
                      <Loader2 className="animate-spin" />
                    ) : (
                      <ImagePlus />
                    )}
                    {uploadingPhoto ? t("Uploading...") : t("Choose Photo")}
                  </Button>
                </div>

                {photos.length > 0 && (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {photos.map((photo, idx) => (
                      <div
                        key={photo.media_id}
                        className="group relative overflow-hidden rounded-lg border bg-muted/30"
                      >
                        <img
                          src={photo.url}
                          alt={`${t("Listing photo")} ${idx + 1}`}
                          className="h-28 w-full object-cover"
                        />
                        {idx === 0 && (
                          <span className="absolute left-1.5 top-1.5 rounded bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-primary-foreground">
                            {t("Cover")}
                          </span>
                        )}
                        <div className="flex items-center justify-between gap-1 p-1.5 text-[11px]">
                          {idx > 0 ? (
                            <button
                              type="button"
                              disabled={busyPhotoId === photo.media_id}
                              onClick={() => void handleSetCover(idx)}
                              className="text-primary hover:underline disabled:opacity-50"
                            >
                              {t("Make cover")}
                            </button>
                          ) : (
                            <span className="text-muted-foreground">
                              {t("Primary")}
                            </span>
                          )}
                          <button
                            type="button"
                            aria-label={t("Delete photo")}
                            disabled={busyPhotoId === photo.media_id}
                            onClick={() => void handleDeletePhoto(photo.media_id)}
                            className="text-destructive hover:opacity-80 disabled:opacity-50"
                          >
                            {busyPhotoId === photo.media_id ? (
                              <Loader2 className="size-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="size-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {photoError && (
              <p
                role="alert"
                className="text-xs font-medium text-destructive"
              >
                {photoError}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={finishAndClose}
                disabled={uploadingPhoto || Boolean(busyPhotoId)}
              >
                {t("Skip")}
                <ArrowRight className="size-4" />
              </Button>
              <Button
                type="button"
                onClick={finishAndClose}
                disabled={uploadingPhoto || Boolean(busyPhotoId)}
              >
                <Check className="size-4" />
                {t("Done")}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}