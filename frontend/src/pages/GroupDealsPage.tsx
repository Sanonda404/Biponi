import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ExternalLink, RefreshCw, Users } from "lucide-react";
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
import { BottomSheet } from "../components/kit/BottomSheet";
import { EmptyState, SkeletonCards } from "../components/kit/States";
import { TabPanel, UnderlineTabs } from "../components/kit/UnderlineTabs";
import { DESKTOP_QUERY, useMediaQuery } from "../hooks/use-media-query";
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

const EMPTY: Record<GroupTab, string> = {
  joined: "You have not joined or started a group yet.",
  invited: "No invitations right now.",
  requested: "You have no join requests waiting.",
  near: "No open groups near you right now.",
};

/** A row of small, swipeable filter chips (one choice). */
function ChipRow<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const { t } = useLanguage();
  return (
    <div className="flex items-center gap-2">
      <span className="shrink-0 text-xs font-medium text-muted-foreground">{t(label)}</span>
      <div role="group" aria-label={t(label)} className="-mr-4 flex gap-1.5 overflow-x-auto pr-4 no-scrollbar sm:mr-0 sm:flex-wrap sm:pr-0">
        {options.map((option) => {
          const on = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(option.value)}
              className={cn(
                "h-8 shrink-0 rounded-full border px-3 text-xs font-medium transition-[background-color,color,border-color,transform] duration-150 active:scale-[0.97] pointer-coarse:h-10",
                on
                  ? "border-primary/50 bg-secondary text-secondary-foreground"
                  : "bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              {t(option.label)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function GroupDealsPage() {
  const { t } = useLanguage();
  const desktop = useMediaQuery(DESKTOP_QUERY);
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

  const closeDetail = () => setSelectedPool(null);
  const detailTitle = t(selectedPool?.mode === "sell" ? "Group Sell Pool Details" : "Group Buy Pool Details");
  const fullPageLink = selectedPool && (
    <Button variant="outline" size="sm" asChild>
      <Link to={`/group-deals/${selectedPool.mode}/${selectedPool.groupId}`}>
        <ExternalLink className="size-3.5" />
        {t("Full page")}
      </Link>
    </Button>
  );
  const detail = selectedPool && (
    <GroupDetailPanel
      mode={selectedPool.mode}
      groupId={selectedPool.groupId}
      currentUserId={currentUserId}
      onUpdated={() => void loadGroups(true)}
    />
  );

  return (
    <TradePageFrame
      title={isFarmer ? "Group Sell Pools" : "Group Buy Pools"}
      description={
        isFarmer
          ? "Sell together with farmers near you: pool your harvest to reach bigger buyers."
          : "Buy together with other buyers: pool your orders for a better price."
      }
      back={{ to: "/", label: isFarmer ? "Back to dashboard" : "Back to marketplace" }}
      actions={
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={refreshing}
          onClick={() => void loadGroups(true)}
        >
          <RefreshCw className={`size-4 ${refreshing ? "animate-spin" : ""}`} aria-hidden />
          {t("Refresh")}
        </Button>
      }
    >
      <UnderlineTabs
        label={t("Group deal relationship tabs")}
        idPrefix="group-deals"
        value={activeTab}
        onChange={setActiveTab}
        className="-mx-4 px-4 sm:mx-0 sm:px-0"
        items={tabs.map((tab) => ({
          value: tab.id,
          label: t(tab.label),
          badge: (
            <span
              className={cn(
                "rounded-full px-1.5 text-[11px] font-semibold leading-5 tabular",
                activeTab === tab.id ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
              )}
            >
              {loading ? "–" : tab.count}
            </span>
          ),
        }))}
      />

      <div className="space-y-2">
        {activeTab === "near" && (
          <ChipRow
            label="Nearby area"
            value={nearScope}
            onChange={setNearScope}
            options={[
              { value: "all", label: "Upazila & District" },
              { value: "near_upazila", label: "Same Upazila" },
              { value: "near_district", label: "Same District" },
            ] as const}
          />
        )}
        <ChipRow
          label="Pickup mode"
          value={pickupFilter}
          onChange={setPickupFilter}
          options={[
            { value: "all", label: "All pickup modes" },
            { value: "hub_pickup", label: "Hub Pickup" },
            { value: "shared_transport", label: "Shared Transport" },
            { value: "seller_pickup", label: "Seller Pickup" },
          ] as const}
        />
      </div>

      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {t(error)}
        </p>
      )}

      <TabPanel idPrefix="group-deals" value={activeTab}>
        {loading ? (
          <SkeletonCards count={3} className="lg:grid-cols-3" />
        ) : filteredGroups.length === 0 ? (
          <EmptyState
            icon={<Users />}
            title={t(pickupFilter === "all" ? EMPTY[activeTab] : "No group deals in this view.")}
            action={
              pickupFilter !== "all" ? (
                <Button type="button" variant="outline" size="sm" onClick={() => setPickupFilter("all")}>
                  {t("All pickup modes")}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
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
      </TabPanel>

      {/* Details: a dialog on desktop, a bottom sheet on phones; both link to the full page. */}
      {desktop ? (
        <Dialog
          open={selectedPool !== null}
          onOpenChange={(open) => {
            if (!open) closeDetail();
          }}
        >
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader className="flex flex-row items-center justify-between gap-2 pr-6">
              <DialogTitle>{detailTitle}</DialogTitle>
              {fullPageLink}
            </DialogHeader>
            {detail}
          </DialogContent>
        </Dialog>
      ) : (
        <BottomSheet
          open={selectedPool !== null}
          onOpenChange={(open) => {
            if (!open) closeDetail();
          }}
          title={detailTitle}
          footer={fullPageLink}
        >
          {detail}
        </BottomSheet>
      )}
    </TradePageFrame>
  );
}
