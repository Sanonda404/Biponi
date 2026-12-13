import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowUpRight,
  Coins,
  Loader2,
  Handshake,
  SearchX,
  ShoppingBag,
  Sparkles,
} from "lucide-react";
import { Button } from "../components/ui/button";
import { useLanguage } from "../components/language-context";
import { BuyerShell } from "../components/buyer/BuyerShell";
import {
  ListingDetailSkeleton,
  ListingDetailView,
} from "../components/buyer/ListingDetailView";
import { ErrorNotice, Notice } from "../components/buyer/ListingResults";
import { useApiResource } from "../hooks/use-api-resource";
import { useAuth } from "../hooks/use-auth";
import { ApiError, getApiErrorMessage } from "../api/api";
import { marketplaceApi } from "../lib/marketplace-api";
import { backToMarketplace, isListingId } from "../lib/marketplace-query";
import { negotiationApi } from "../api/negotiationApi";
import type {
  ListingFarmerSummary,
  NegotiationThread,
} from "../types/negotiation";

function NotFound({ back }: { back: string }) {
  const { t } = useLanguage();
  return (
    <Notice
      icon={<SearchX className="size-10" />}
      title={t("Listing not available")}
      action={
        <Button asChild>
          <Link to={back}>{t("Back to marketplace")}</Link>
        </Button>
      }
    >
      {t("This listing was not found or is no longer available.")}
    </Notice>
  );
}

export function ListingDetailPage() {
  const { t, language } = useLanguage();
  const locale = language === "bn" ? "bn-BD" : "en-BD";
  const { listingId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { state: authState } = useAuth();

  const back = backToMarketplace(location.state);
  const valid = isListingId(listingId);

  const { state, reload } = useApiResource(valid ? listingId : null, (signal) =>
    marketplaceApi.listing(listingId ?? "", signal),
  );

  const currentUserId =
    authState.status === "authenticated" ? authState.user.user_id : null;
  const currentRole =
    authState.status === "authenticated" ? authState.user.role : "buyer";

  const listingRecord = state.status === "success" ? state.data : null;
  const isFarmerView =
    currentRole === "farmer" ||
    Boolean(
      currentUserId &&
        listingRecord &&
        "farmer_id" in listingRecord &&
        listingRecord.farmer_id === currentUserId,
    );

  const [farmerSummary, setFarmerSummary] =
    useState<ListingFarmerSummary | null>(null);
  const [threads, setThreads] = useState<NegotiationThread[]>([]);
  const [startingThread, setStartingThread] = useState(false);
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    if (!valid || !listingId || authState.status !== "authenticated") return;
    let active = true;
    const controller = new AbortController();

    if (isFarmerView) {
      void negotiationApi
        .getListingSummary(listingId, controller.signal)
        .then((summary) => {
          if (active) setFarmerSummary(summary);
        })
        .catch(() => {
          // Handled gracefully by summary fallback
        });
    } else {
      void negotiationApi
        .listThreads({ listing_id: listingId }, controller.signal)
        .then((list) => {
          if (active) setThreads(list);
        })
        .catch(() => {
          // Ignore if no threads yet
        });
    }

    return () => {
      active = false;
      controller.abort();
    };
  }, [valid, listingId, authState.status, isFarmerView]);

  const existingBuyerThread = useMemo(() => {
    if (!listingId) return null;
    const matching = threads.filter((th) => th.listing_id === listingId);
    return (
      matching.find((th) => th.status === "open") ?? matching[0] ?? null
    );
  }, [threads, listingId]);

  async function handleNegotiateClick() {
    if (!listingId || startingThread) return;
    setActionError("");

    if (existingBuyerThread) {
      navigate(`/negotiations/${existingBuyerThread.thread_id}`);
      return;
    }

    setStartingThread(true);
    try {
      const thread = await negotiationApi.createOrGetThread({
        thread_type: "trade",
        listing_id: listingId,
      });
      navigate(`/negotiations/${thread.thread_id}`);
    } catch (err) {
      setActionError(
        getApiErrorMessage(err, t("Could not start negotiation.")),
      );
    } finally {
      setStartingThread(false);
    }
  }

  let content;
  if (!valid) {
    content = <NotFound back={back} />;
  } else if (state.status === "loading") {
    content = <ListingDetailSkeleton />;
  } else if (state.status === "error") {
    const missing =
      state.error instanceof ApiError &&
      (state.error.status === 404 || state.error.status === 422);
    content = missing ? (
      <NotFound back={back} />
    ) : (
      <ErrorNotice
        error={state.error}
        onRetry={reload}
        title="Could not load this listing"
      />
    );
  } else if (isFarmerView) {
    const summary = farmerSummary ?? {
      listing_id: listingId ?? "",
      total_earned_bdt: 0,
      orders_count: 0,
      negotiations_count: threads.length,
      open_negotiations_count: threads.filter((th) => th.status === "open")
        .length,
    };

    content = (
      <div className="space-y-6">
        <ListingDetailView listing={state.data} />

        <section
          aria-label={t("Listing summary")}
          className="rounded-xl border bg-card p-5 shadow-xs sm:p-6"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold">
                {t("Listing performance summary")}
              </h2>
              <p className="text-xs text-muted-foreground">
                {t("Earnings, orders, and negotiation activity for this post")}
              </p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-lg border bg-muted/30 p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{t("Total earned")}</span>
                <Coins className="size-4 text-primary" />
              </div>
              <p className="mt-2 text-2xl font-bold text-primary">
                ৳{summary.total_earned_bdt.toLocaleString(locale)}
              </p>
            </div>

            <div className="rounded-lg border bg-muted/30 p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{t("Orders")}</span>
                <ShoppingBag className="size-4 text-primary" />
              </div>
              <p className="mt-2 text-2xl font-bold">
                {summary.orders_count.toLocaleString(locale)}
              </p>
            </div>

            <div className="rounded-lg border bg-muted/30 p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{t("Negotiations")}</span>
                <Handshake className="size-4 text-primary" />
              </div>
              <p className="mt-2 text-2xl font-bold">
                {summary.negotiations_count.toLocaleString(locale)}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {summary.open_negotiations_count.toLocaleString(locale)}{" "}
                {t("open threads")}
              </p>
            </div>
          </div>

          {threads.length > 0 && (
            <div className="mt-5 border-t pt-4">
              <h3 className="mb-2.5 text-sm font-semibold">
                {t("Negotiation threads")}
              </h3>
              <div className="space-y-2">
                {threads.map((th) => (
                  <div
                    key={th.thread_id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-background px-3.5 py-2.5 text-sm"
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs text-muted-foreground">
                        #{th.thread_id.slice(0, 8)}
                      </span>
                      <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium capitalize">
                        {t(th.status ?? "open")}
                      </span>
                    </div>
                    <Button variant="ghost" size="sm" asChild>
                      <Link to={`/negotiations/${th.thread_id}`}>
                        {t("Open negotiation")}
                        <ArrowUpRight className="size-4" />
                      </Link>
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    );
  } else {
    content = (
      <div className="space-y-6">
        <ListingDetailView listing={state.data} />

        <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-card p-5 shadow-xs sm:p-6">
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 text-xs font-medium text-primary">
              <Sparkles className="size-4" />
              <span>{t("Direct farm bargaining")}</span>
            </div>
            <h2 className="text-lg font-semibold">
              {existingBuyerThread
                ? t("You already have a negotiation for this listing")
                : t("Want to bargain on price, quantity, or delivery?")}
            </h2>
            <p className="text-xs text-muted-foreground">
              {existingBuyerThread
                ? t(
                    "Continue your existing offer history and chat in the negotiation room.",
                  )
                : t(
                    "Start a negotiation thread to propose your rate per kg, quantity, and delivery date.",
                  )}
            </p>
          </div>

          <div className="flex flex-col items-end gap-2">
            <Button
              type="button"
              size="lg"
              disabled={startingThread}
              onClick={() => void handleNegotiateClick()}
            >
              {startingThread ? (
                <Loader2 className="animate-spin" />
              ) : (
                <Handshake />
              )}
              {existingBuyerThread
                ? t("Go to negotiation details")
                : startingThread
                  ? t("Starting negotiation...")
                  : t("Negotiate / Bargain")}
            </Button>

            {actionError && (
              <p role="alert" className="text-xs font-medium text-destructive">
                {actionError}
              </p>
            )}
          </div>
        </section>
      </div>
    );
  }

  return (
    <BuyerShell>
      <main className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6">
        <Link
          to={back}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          <ArrowLeft className="size-4" />
          {t("Back to marketplace")}
        </Link>
        {content}
      </main>
    </BuyerShell>
  );
}