import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ExternalLink, Loader2, Plus, ShoppingCart, Sprout } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { field } from "../market-ui";
import { getApiErrorMessage } from "../../api/api";
import { groupDealsApi } from "../../api/groupDealsApi";
import type {
  GroupBuyOut,
  GroupDealMode,
  GroupSellOut,
  PickupMode,
} from "../../types/groupDeals";
import { GroupDealCard } from "./GroupDealCards";
import { GroupDetailPanel } from "./GroupDetailPanel";

interface ListingGroupDealsSectionProps {
  listingId: string;
  isFarmerRole: boolean;
  isListingOwner: boolean;
  currentUserId: string | null;
}

export function ListingGroupDealsSection({
  listingId,
  isFarmerRole,
  isListingOwner,
  currentUserId,
}: ListingGroupDealsSectionProps) {
  const { t } = useLanguage();

  const [sellPools, setSellPools] = useState<GroupSellOut[]>([]);
  const [buyPools, setBuyPools] = useState<GroupBuyOut[]>([]);
  const [loading, setLoading] = useState(true);

  const [activePool, setActivePool] = useState<{
    mode: GroupDealMode;
    groupId: string;
  } | null>(null);

  const [createMode, setCreateMode] = useState<GroupDealMode | null>(null);
  const [initialQty, setInitialQty] = useState("");
  const [priceLimit, setPriceLimit] = useState("");
  const [maxQty, setMaxQty] = useState("");
  const [pickupMode, setPickupMode] = useState<PickupMode>("hub_pickup");
  const [pickupLocation, setPickupLocation] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");

  const loadListingPools = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      try {
        if (isFarmerRole) {
          const sells = await groupDealsApi.listGroupSells(
            { listing_id: listingId },
            signal,
          );
          if (signal?.aborted) return;
          setSellPools(sells);
          setBuyPools([]);
        } else {
          const buys = await groupDealsApi.listGroupBuys(
            { listing_id: listingId },
            signal,
          );
          if (signal?.aborted) return;
          setBuyPools(buys);
          setSellPools([]);
        }
      } catch {
        // Ignore if none exist
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [listingId, isFarmerRole],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadListingPools(controller.signal);
    return () => controller.abort();
  }, [loadListingPools]);

  async function handleCreatePool(e: FormEvent) {
    e.preventDefault();
    if (!createMode || creating) return;
    setCreating(true);
    setError("");

    try {
      if (createMode === "sell") {
        const created = await groupDealsApi.createGroupSell({
          listing_id: listingId,
          min_price: priceLimit.trim(),
          max_qty: maxQty.trim() ? maxQty.trim() : null,
          pickup_mode: pickupMode,
          pickup_location: pickupLocation.trim() || null,
        });
        setCreateMode(null);
        await loadListingPools();
        setActivePool({ mode: "sell", groupId: created.group_id });
      } else {
        const created = await groupDealsApi.createGroupBuy({
          listing_id: listingId,
          initial_qty_kg: initialQty.trim(),
          max_price: priceLimit.trim(),
          max_qty: maxQty.trim() ? maxQty.trim() : null,
          pickup_mode: pickupMode,
          pickup_location: pickupLocation.trim() || null,
        });
        setCreateMode(null);
        await loadListingPools();
        setActivePool({ mode: "buy", groupId: created.group_id });
      }
      setInitialQty("");
      setPriceLimit("");
      setMaxQty("");
      setPickupLocation("");
    } catch (err) {
      setError(getApiErrorMessage(err, "Failed to create group pool."));
    } finally {
      setCreating(false);
    }
  }

  if (loading) return null;

  const openSellPool =
    sellPools.find((s) => s.status === "open") ?? sellPools[0] ?? null;

  return (
    <section className="space-y-4 rounded-xl border bg-card p-5 shadow-xs sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">
            {t(isFarmerRole ? "Group Sell Pools" : "Group Buy Pools")}
          </h2>
          <p className="text-xs text-muted-foreground">
            {t(
              isFarmerRole
                ? "Pool supply with neighboring farmers on this listing."
                : "Combine bulk demand with other buyers on this listing.",
            )}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {isFarmerRole && isListingOwner && !openSellPool && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCreateMode("sell")}
            >
              <Sprout className="size-4" />
              {t("Create Group Sell Pool")}
            </Button>
          )}

          {!isFarmerRole && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCreateMode("buy")}
            >
              <ShoppingCart className="size-4" />
              {t("Start Group Buy")}
            </Button>
          )}
        </div>
      </div>

      {/* Farmer: Active Group Sell Pool */}
      {isFarmerRole && openSellPool && (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-primary">
            {t("Active Group Sell Pool")}
          </p>
          <GroupDealCard
            mode="sell"
            deal={openSellPool}
            onSelect={(m, id) => setActivePool({ mode: m, groupId: id })}
          />
        </div>
      )}

      {/* Buyer: Open Group Buy Pools */}
      {!isFarmerRole && buyPools.length > 0 && (
        <div className="space-y-2 pt-2">
          <p className="text-xs font-semibold text-primary">
            {t("Open Buying Groups for this Listing")} ({buyPools.length})
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            {buyPools.map((bp) => (
              <GroupDealCard
                key={bp.group_id}
                mode="buy"
                deal={bp}
                onSelect={(m, id) => setActivePool({ mode: m, groupId: id })}
              />
            ))}
          </div>
        </div>
      )}

      {/* Create Modal */}
      <Dialog
        open={createMode !== null}
        onOpenChange={(open) => {
          if (!open) {
            setCreateMode(null);
            setError("");
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {t(
                createMode === "sell"
                  ? "Create Group Sell Pool"
                  : "Start Group Buy",
              )}
            </DialogTitle>
            <DialogDescription>
              {t(
                createMode === "sell"
                  ? "Allow neighboring farmers to pool their harvest into this listing."
                  : "Combine your order quantity with other buyers for bulk terms.",
              )}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreatePool} className="space-y-3">
            {createMode === "buy" && (
              <label className="block text-xs font-medium">
                {t("Your initial quantity (kg)")}
                <input
                  required
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={initialQty}
                  onChange={(e) => setInitialQty(e.target.value)}
                  placeholder="150"
                  className={`${field} mt-1`}
                />
              </label>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs font-medium">
                {t(
                  createMode === "sell"
                    ? "Minimum price per kg you accept"
                    : "Maximum price per kg you can pay",
                )}
                <input
                  required
                  type="number"
                  min="0"
                  step="0.01"
                  value={priceLimit}
                  onChange={(e) => setPriceLimit(e.target.value)}
                  placeholder="42.00"
                  className={`${field} mt-1`}
                />
              </label>

              <label className="block text-xs font-medium">
                {t("Max pool quantity (kg, optional)")}
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={maxQty}
                  onChange={(e) => setMaxQty(e.target.value)}
                  placeholder={t("Uncapped")}
                  className={`${field} mt-1`}
                />
              </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs font-medium">
                {t("Pickup mode")}
                <select
                  value={pickupMode}
                  onChange={(e) => setPickupMode(e.target.value as PickupMode)}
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
                {t("Pickup location / hub")}
                <input
                  type="text"
                  value={pickupLocation}
                  onChange={(e) => setPickupLocation(e.target.value)}
                  placeholder={t("e.g. Jessore Sadar Hub")}
                  className={`${field} mt-1`}
                />
              </label>
            </div>

            {error && (
              <p role="alert" className="text-xs font-medium text-destructive">
                {t(error)}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateMode(null)}
              >
                {t("Cancel")}
              </Button>
              <Button type="submit" disabled={creating}>
                {creating ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <Plus className="size-4" />
                )}
                {t("Create Pool")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Pool Detail Drawer/Modal */}
      <Dialog
        open={activePool !== null}
        onOpenChange={(open) => {
          if (!open) setActivePool(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader className="flex flex-row items-center justify-between gap-2 pr-6">
            <DialogTitle>
              {t(
                activePool?.mode === "sell"
                  ? "Group Sell Pool Details"
                  : "Group Buy Pool Details",
              )}
            </DialogTitle>
            {activePool && (
              <Button variant="outline" size="sm" asChild>
                <Link
                  to={`/group-deals/${activePool.mode}/${activePool.groupId}`}
                >
                  <ExternalLink className="size-3.5" />
                  {t("Full page")}
                </Link>
              </Button>
            )}
          </DialogHeader>

          {activePool && (
            <GroupDetailPanel
              mode={activePool.mode}
              groupId={activePool.groupId}
              currentUserId={currentUserId}
              onUpdated={() => void loadListingPools()}
            />
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}