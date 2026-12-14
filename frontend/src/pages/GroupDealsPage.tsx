import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ExternalLink, Loader2, RefreshCw, Users } from "lucide-react";
import { useLanguage } from "../components/language-context";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import { useAuth } from "../hooks/use-auth";
import { getApiErrorMessage } from "../api/api";
import { groupDealsApi } from "../api/groupDealsApi";
import { GroupDealCard } from "../components/group-deals/GroupDealCards";
import { GroupDetailPanel } from "../components/group-deals/GroupDetailPanel";
import { TradePageFrame } from "../components/trade/TradePageFrame";
import { cn } from "../lib/utils";
import type {
  GroupBuyOut,
  GroupDealMode,
  GroupDealSummaryOut,
  GroupSellOut,
  PickupMode,
} from "../types/groupDeals";

type GroupTab = "joined" | "invited" | "requested" | "near";
type NearScopeFilter = "all" | "near_upazila" | "near_district";
type PickupFilter = "all" | PickupMode;

function summaryToCardDeal(item: GroupDealSummaryOut): {
  mode: GroupDealMode;
  deal: GroupSellOut | GroupBuyOut;
} {
  if (item.deal_type === "sell") {
    const sellDeal: GroupSellOut = {
      group_id: item.group_id,
      listing_id: item.listing_id,
      creator_id: item.creator_id,
      max_qty: item.max_qty,
      cur_qty: item.cur_qty,
      min_price: item.price_limit,
      pickup_mode: item.pickup_mode,
      pickup_location: item.pickup_location,
      status: item.status,
      created_at: item.created_at,
    };
    return { mode: "sell", deal: sellDeal };
  }

  const buyDeal: GroupBuyOut = {
    group_id: item.group_id,
    listing_id: item.listing_id,
    creator_id: item.creator_id,
    order_id: item.order_id ?? null,
    max_qty: item.max_qty,
    cur_qty: item.cur_qty,
    max_price: item.price_limit,
    pickup_mode: item.pickup_mode,
    pickup_location: item.pickup_location,
    status: item.status,
    created_at: item.created_at,
  };
  return { mode: "buy", deal: buyDeal };
}

export function GroupDealsPage() {
  const { t } = useLanguage();
  const { state: authState } = useAuth();

  const currentUserId =
    authState.status === "authenticated" ? authState.user.user_id : null;
  const isFarmer =
    authState.status === "authenticated" && authState.user.role === "farmer";

  const [activeTab, setActiveTab] = useState<GroupTab>("joined");
  const [nearScope, setNearScope] = useState<NearScopeFilter>("all");
  const [pickupFilter, setPickupFilter] = useState<PickupFilter>("all");

  const [groups, setGroups] = useState<GroupDealSummaryOut[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const [selectedPool, setSelectedPool] = useState<{
    mode: GroupDealMode;
    groupId: string;
  } | null>(null);

  const loadGroups = useCallback(
    async (isManual = false, signal?: AbortSignal) => {
      if (isManual) setRefreshing(true);
      else setLoading(true);
      setError("");

      try {
        const data = await groupDealsApi.getMyGroups("all", signal);
        if (signal?.aborted) return;
        setGroups(data);
      } catch (err) {
        if (!signal?.aborted) {
          setError(getApiErrorMessage(err, "Failed to load group deals."));
        }
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadGroups(false, controller.signal);
    return () => controller.abort();
  }, [loadGroups]);

  const tabCounts = useMemo(() => {
    let joined = 0;
    let invited = 0;
    let requested = 0;
    let near = 0;

    for (const g of groups) {
      if (g.my_relationship === "joined" || g.my_relationship === "creator") {
        joined += 1;
      } else if (g.my_relationship === "invited") {
        invited += 1;
      } else if (g.my_relationship === "requested") {
        requested += 1;
      } else if (
        g.my_relationship === "near_upazila" ||
        g.my_relationship === "near_district"
      ) {
        near += 1;
      }
    }

    return { joined, invited, requested, near };
  }, [groups]);

  const filteredGroups = useMemo(() => {
    return groups
      .filter((g) => {
        if (activeTab === "joined") {
          return (
            g.my_relationship === "joined" || g.my_relationship === "creator"
          );
        }
        if (activeTab === "invited") {
          return g.my_relationship === "invited";
        }
        if (activeTab === "requested") {
          return g.my_relationship === "requested";
        }
        const isNear =
          g.my_relationship === "near_upazila" ||
          g.my_relationship === "near_district";
        if (!isNear) return false;
        if (nearScope !== "all" && g.my_relationship !== nearScope) {
          return false;
        }
        return true;
      })
      .filter((g) =>
        pickupFilter === "all" ? true : g.pickup_mode === pickupFilter,
      )
      .sort(
        (a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      );
  }, [groups, activeTab, nearScope, pickupFilter]);

  const tabs: Array<{ id: GroupTab; label: string; count: number }> = [
    { id: "joined", label: "Already Joined", count: tabCounts.joined },
    { id: "invited", label: "Invited", count: tabCounts.invited },
    { id: "requested", label: "Join Request Sent", count: tabCounts.requested },
    { id: "near", label: "Other Groups Near Me", count: tabCounts.near },
  ];

  return (
    <TradePageFrame
      title={isFarmer ? "Group Sell Pools" : "Group Buy Pools"}
      back={
        isFarmer
          ? { to: "/farmer-dashboard", label: "Back to dashboard" }
          : { to: "/", label: "Back to marketplace" }
      }
      actions={
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={refreshing}
          onClick={() => void loadGroups(true)}
        >
          <RefreshCw
            className={`size-4 ${refreshing ? "animate-spin" : ""}`}
          />
          {t("Refresh")}
        </Button>
      }
    >
      {/* Four Relationship Tabs + Nearby Scope + Secondary Pickup Filter */}
      <section className="space-y-3 rounded-xl border bg-card p-4 shadow-xs">
        <div
          role="tablist"
          aria-label={t("Group deal relationship tabs")}
          className="flex flex-wrap gap-2"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors",
                  active
                    ? "border-primary bg-primary text-primary-foreground"
                    : "bg-background text-muted-foreground hover:border-primary/50 hover:text-foreground",
                )}
              >
                {t(tab.label)} ({tab.count})
              </button>
            );
          })}
        </div>

        {activeTab === "near" && (
          <div className="flex flex-wrap items-center gap-1.5 border-t pt-3">
            <span className="mr-1 text-xs font-medium text-muted-foreground">
              {t("Nearby area")}:
            </span>
            {(
              [
                { value: "all", label: "Upazila & District" },
                { value: "near_upazila", label: "Same Upazila" },
                { value: "near_district", label: "Same District" },
              ] as const
            ).map((sc) => (
              <button
                key={sc.value}
                type="button"
                onClick={() => setNearScope(sc.value)}
                className={cn(
                  "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                  nearScope === sc.value
                    ? "border-primary/50 bg-primary/10 text-primary"
                    : "bg-background text-muted-foreground hover:text-foreground",
                )}
              >
                {t(sc.label)}
              </button>
            ))}
          </div>
        )}

        {/* Secondary Pickup Mode Filter */}
        <div className="flex flex-wrap items-center gap-1.5 border-t pt-3">
          <span className="mr-1 text-xs font-medium text-muted-foreground">
            {t("Pickup mode")}:
          </span>
          {(
            [
              { value: "all", label: "All pickup modes" },
              { value: "hub_pickup", label: "Hub Pickup" },
              { value: "shared_transport", label: "Shared Transport" },
              { value: "seller_pickup", label: "Seller Pickup" },
            ] as const
          ).map((pm) => (
            <button
              key={pm.value}
              type="button"
              onClick={() => setPickupFilter(pm.value)}
              className={cn(
                "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                pickupFilter === pm.value
                  ? "border-primary/50 bg-primary/10 text-primary"
                  : "bg-background text-muted-foreground hover:text-foreground",
              )}
            >
              {t(pm.label)}
            </button>
          ))}
        </div>
      </section>

      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {t(error)}
        </p>
      )}

      {loading ? (
        <div className="flex min-h-[35vh] items-center justify-center">
          <Loader2 className="size-6 animate-spin text-primary" />
        </div>
      ) : filteredGroups.length === 0 ? (
        <div className="rounded-xl border bg-card p-10 text-center">
          <Users className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-2 text-sm text-muted-foreground">
            {t("No group deals in this view.")}
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredGroups.map((item) => {
            const { mode, deal } = summaryToCardDeal(item);
            return (
             <GroupDealCard
                key={`${item.deal_type}-${item.group_id}`}
                mode={mode}
                deal={deal}
                relationship={item.my_relationship}
                onSelect={(m, id) => setSelectedPool({ mode: m, groupId: id })}
              />
            );
          })}
        </div>
      )}

      {/* Detail Modal/Drawer + Full Page Link */}
      <Dialog
        open={selectedPool !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedPool(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader className="flex flex-row items-center justify-between gap-2 pr-6">
            <DialogTitle>
              {t(
                selectedPool?.mode === "sell"
                  ? "Group Sell Pool Details"
                  : "Group Buy Pool Details",
              )}
            </DialogTitle>
            {selectedPool && (
              <Button variant="outline" size="sm" asChild>
                <Link
                  to={`/group-deals/${selectedPool.mode}/${selectedPool.groupId}`}
                >
                  <ExternalLink className="size-3.5" />
                  {t("Full page")}
                </Link>
              </Button>
            )}
          </DialogHeader>

          {selectedPool && (
            <GroupDetailPanel
              mode={selectedPool.mode}
              groupId={selectedPool.groupId}
              currentUserId={currentUserId}
              onUpdated={() => void loadGroups(true)}
            />
          )}
        </DialogContent>
      </Dialog>
    </TradePageFrame>
  );
}