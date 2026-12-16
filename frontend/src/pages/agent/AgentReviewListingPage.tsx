import { useEffect, useState } from "react";
import { Check, Loader2, X } from "lucide-react";
import { AgentNavbar } from "../../components/agent/AgentNavbar";
import { Button } from "../../components/ui/button";
import { useLanguage } from "../../components/language-context";
import { districtAgentApi } from "../../api/districtAgentApi";
import type { PendingListingItem } from "../../types/districtAgent";
import { formatQuantity, perUnitLabel, unitOf } from "../../lib/units";
import type { SellingUnit } from "../../lib/marketplace-types";

export function AgentReviewListingsPage() {
  const { t, language } = useLanguage();
  const [listings, setListings] = useState<PendingListingItem[]>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    districtAgentApi
      .listPendingListings()
      .then((rows) => {
        if (active) setListings(rows);
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load listings.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleDecision(listingId: string, status: "active" | "rejected") {
    if (busyId) return;
    const reason = (reasons[listingId] ?? "").trim();
    if (status === "rejected" && !reason) {
      setError("Rejection reason is required when rejecting a listing.");
      return;
    }

    setBusyId(listingId);
    setError("");
    try {
      await districtAgentApi.reviewListing(listingId, {
        status,
        reject_reason: status === "rejected" ? reason : null,
      });
      setListings((prev) => prev.filter((item) => item.listing_id !== listingId));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to review listing.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="min-h-dvh bg-background">
      <AgentNavbar />
      <main className="mx-auto max-w-4xl space-y-5 px-4 py-6">
        <h1 className="font-display text-2xl font-bold">{t("Review Listings")}</h1>

        {error && (
          <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
            {t(error)}
          </p>
        )}

        {loading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t("Loading…")}
          </div>
        ) : listings.length === 0 ? (
          <p className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
            {t("No pending listings in your district.")}
          </p>
        ) : (
          <div className="space-y-4">
            {listings.map((item) => {
              const cropName =
                language === "bn"
                  ? item.crop_name_bn || item.crop?.bn || item.crop_name_en
                  : item.crop_name_en || item.crop?.en || item.crop_name_bn;
              const upazila =
                language === "bn"
                  ? item.upazila_name_bn || item.upazila?.bn || item.upazila_name_en
                  : item.upazila_name_en || item.upazila?.en || item.upazila_name_bn;

              return (
                <article key={item.listing_id} className="space-y-3 rounded-lg border bg-card p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h2 className="text-base font-bold">{cropName}</h2>
                      <p className="text-xs text-muted-foreground">
                        {item.farmer_name} ({item.farmer_phone})
                        {upazila ? ` · ${upazila}` : ""}
                      </p>
                    </div>
                    {/* The listing's own unit: a piece listing is never shown in kg. */}
                    <div className="text-right text-sm font-semibold">
                      <p>{t(formatQuantity(item.quantity_kg, unitOf({ selling_unit: item.selling_unit as SellingUnit })))}</p>
                      <p className="text-xs text-muted-foreground">
                        ৳{item.asking_price_per_kg} {t(perUnitLabel(unitOf({ selling_unit: item.selling_unit as SellingUnit })))}
                      </p>
                    </div>
                  </div>

                  {item.description && (
                    <p className="text-sm text-muted-foreground">{item.description}</p>
                  )}

                  <div className="flex flex-col gap-2 pt-2 sm:flex-row sm:items-center">
                    <input
                      type="text"
                      value={reasons[item.listing_id] ?? ""}
                      onChange={(e) =>
                        setReasons((prev) => ({ ...prev, [item.listing_id]: e.target.value }))
                      }
                      placeholder={t("Enter reason for rejecting this listing")}
                      className="h-9 flex-1 rounded-md border bg-background px-3 text-sm"
                    />
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        size="sm"
                        disabled={busyId === item.listing_id}
                        onClick={() => void handleDecision(item.listing_id, "active")}
                      >
                        <Check className="size-4" />
                        {t("Approve")}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        disabled={busyId === item.listing_id}
                        onClick={() => void handleDecision(item.listing_id, "rejected")}
                      >
                        <X className="size-4" />
                        {t("Reject")}
                      </Button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}