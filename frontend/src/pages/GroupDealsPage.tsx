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
  GroupSellOut,
  GroupStatus,
  PickupMode,
} from "../types/groupDeals";

type PickupFilter = "all" | PickupMode;

export function GroupDealsPage() {
  const { t } = useLanguage();
  const { state: authState } = useAuth();

  const currentUserId =
    authState.status === "authenticated" ? authState.user.user_id : null;
  const isFarmer =
    authState.status === "authenticated" && authState.user.role === "farmer";
  const roleMode: GroupDealMode = isFarmer ? "sell" : "buy";

  const [statusFilter, setStatusFilter] = useState<GroupStatus>("open");
  const [pickupFilter, setPickupFilter] = useState<PickupFilter>("all");

  const [sells, setSells] = useState<GroupSellOut[]>([]);
  const [buys, setBuys] = useState<GroupBuyOut[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const [selectedPool, setSelectedPool] = useState<{
    mode: GroupDealMode;
    groupId: string;
  } | null>(null);

  const loadPools = useCallback(
    async (isManual = false, signal?: AbortSignal) => {
      if (isManual) setRefreshing(true);
      else setLoading(true);
      setError("");

      try {
        if (roleMode === "sell") {
          const sellList = await groupDealsApi.listGroupSells(
            { status: statusFilter },
            signal,
          );
          if (signal?.aborted) return;
          setSells(sellList);
          setBuys([]);
        } else {
          const buyList = await groupDealsApi.listGroupBuys(
            { status: statusFilter },
            signal,
          );
          if (signal?.aborted) return;
          setBuys(buyList);
          setSells([]);
        }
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
    [roleMode, statusFilter],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadPools(false, controller.signal);
    return () => controller.abort();
  }, [loadPools]);

  const visibleDeals = useMemo(() => {
    const raw =
      roleMode === "sell"
        ? sells.map((deal) => ({ mode: "sell" as const, deal }))
        : buys.map((deal) => ({ mode: "buy" as const, deal }));

    return raw
      .filter((entry) =>
        pickupFilter === "all"
          ? true
          : entry.deal.pickup_mode === pickupFilter,
      )
      .sort(
        (a, b) =>
          new Date(b.deal.created_at).getTime() -
          new Date(a.deal.created_at).getTime(),
      );
  }, [roleMode, sells, buys, pickupFilter]);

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
          onClick={() => void loadPools(true)}
        >
          <RefreshCw
            className={`size-4 ${refreshing ? "animate-spin" : ""}`}
          />
          {t("Refresh")}
        </Button>
      }
    >
      {/* Filters */}
      <section className="space-y-3 rounded-xl border bg-card p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-semibold text-primary">
            {t(
              isFarmer
                ? "Farmer view: Group Sell pools"
                : "Buyer view: Group Buy pools",
            )}
          </span>

          {/* Status Filter */}
          <div className="flex flex-wrap gap-1.5">
            {(["open", "closed", "fulfilled", "cancelled"] as const).map(
              (st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={cn(
                    "rounded-full border px-3 py-1 text-xs font-medium capitalize transition-colors",
                    statusFilter === st
                      ? "border-secondary-foreground bg-secondary text-secondary-foreground"
                      : "bg-background text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t(st)}
                </button>
              ),
            )}
          </div>
        </div>

        {/* Pickup Mode Filter */}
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
      ) : visibleDeals.length === 0 ? (
        <div className="rounded-xl border bg-card p-10 text-center">
          <Users className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-2 text-sm text-muted-foreground">
            {t("No group deals match your current filters.")}
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {visibleDeals.map(({ mode, deal }) => (
            <GroupDealCard
              key={`${mode}-${deal.group_id}`}
              mode={mode}
              deal={deal}
              onSelect={(m, id) => setSelectedPool({ mode: m, groupId: id })}
            />
          ))}
        </div>
      )}

      {/* Quick Detail Drawer/Modal + Full Page Link */}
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
              onUpdated={() => void loadPools(true)}
            />
          )}
        </DialogContent>
      </Dialog>
    </TradePageFrame>
  );
}