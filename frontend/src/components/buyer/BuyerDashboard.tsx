import { useMemo, useRef, type ReactNode } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { Clock, LocateFixed } from "lucide-react";
import { useLanguage } from "../language-context";
import { useAuth } from "../../hooks/use-auth";
import { useApiResource } from "../../hooks/use-api-resource";
import { useLiveResource } from "../../hooks/use-live-resource";
import { tradeApi } from "../../lib/trade-api";
import { TradeSummaryStrip } from "../trade/TradeSummaryStrip";
import type { BuyerProfile } from "../../lib/api";
import { marketplaceApi } from "../../lib/marketplace-api";
import {
  DEFAULT_QUERY,
  PAGE_SIZE,
  clearFilters,
  hasActiveFilters,
  parseMarketQuery,
  placeName,
  toApiParams,
  toSearchParams,
  updateQuery,
  type MarketQuery,
  type ReturnState,
} from "../../lib/marketplace-query";
import type { ListingCard as ListingCardData } from "../../lib/marketplace-types";
import { BuyerWelcome } from "./BuyerWelcome";
import { ListingTile } from "./ListingCard";
import { ListingResults } from "./ListingResults";
import { CategoryChips, LocationFilters, SearchForm, SortSelect } from "./MarketplaceFilters";
import { PaginationBar } from "./PaginationBar";

const HIGHLIGHT_COUNT = 4;

function HighlightStrip({
  title,
  icon,
  items,
  returnState,
}: {
  title: string;
  icon: ReactNode;
  items: ListingCardData[];
  returnState: ReturnState;
}) {
  return (
    <section aria-label={title} className="space-y-3">
      <h2 className="flex items-center gap-2 font-display text-xl font-semibold">
        <span className="text-primary">{icon}</span>
        {title}
      </h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {items.map((listing) => (
          <ListingTile key={listing.listing_id} listing={listing} returnState={returnState} />
        ))}
      </div>
    </section>
  );
}

/** The signed-in buyer's marketplace: real listings from GET /api/listings. */
export function BuyerDashboard() {
  const { t, language } = useLanguage();
  const { state: auth } = useAuth();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const resultsRef = useRef<HTMLElement>(null);

  const query = useMemo(() => parseMarketQuery(params), [params]);
  const filtered = hasActiveFilters(query);
  const showHighlights = !filtered && query.page === 1;
  const returnState: ReturnState = { from: `${location.pathname}${location.search}` };

  const summary = useLiveResource("trade-summary", (signal) => tradeApi.summary(signal), { pollMs: 60_000 });
  const listings = useApiResource(toApiParams(query).toString(), (signal) =>
    marketplaceApi.listings(query, PAGE_SIZE, signal),
  );
  const locations = useApiResource(`${query.districtId ?? ""}:${query.upazilaId ?? ""}`, (signal) =>
    marketplaceApi.locations(query.districtId, query.upazilaId, signal),
  );

  // "Recently added" reuses the main results when they are already newest-first.
  const recentFromMain = showHighlights && query.sort === DEFAULT_QUERY.sort;
  const recent = useApiResource(showHighlights && !recentFromMain ? "recent" : null, (signal) =>
    marketplaceApi.listings(DEFAULT_QUERY, HIGHLIGHT_COUNT, signal),
  );
  const recentItems = recentFromMain
    ? listings.state.status === "success"
      ? listings.state.data.items.slice(0, HIGHLIGHT_COUNT)
      : []
    : recent.state.status === "success"
      ? recent.state.data.items
      : [];

  const home = locations.state.status === "success" ? locations.state.data.home : null;
  const homeDistrict = home?.district ?? null;
  const nearby = useApiResource(showHighlights && homeDistrict ? `near:${homeDistrict.id}` : null, (signal) =>
    marketplaceApi.listings({ ...DEFAULT_QUERY, districtId: homeDistrict?.id ?? null }, HIGHLIGHT_COUNT, signal),
  );

  function apply(patch: Partial<MarketQuery>) {
    setParams(toSearchParams(updateQuery(query, patch)));
  }

  function goToPage(page: number) {
    apply({ page });
    resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  if (auth.status !== "authenticated") return null;
  const profile = auth.profile && "business_name" in auth.profile ? (auth.profile as BuyerProfile) : null;
  const data = listings.state.status === "success" ? listings.state.data : null;

  return (
    <>
      <BuyerWelcome user={auth.user} profile={profile} home={home} />

      <main className="mx-auto max-w-7xl space-y-8 px-4 py-6 sm:px-6">
        <TradeSummaryStrip state={summary.state} role="buyer" />

        <section aria-labelledby="find-crops" className="space-y-4 rounded-lg border bg-card p-4 sm:p-5">
          <h2 id="find-crops" className="font-display text-xl font-semibold">
            {t("Find crops")}
          </h2>
          <SearchForm key={query.q} value={query.q} onSearch={(q) => apply({ q })} />
          <CategoryChips value={query.category} onChange={apply} />
          <LocationFilters query={query} locations={locations.state} onChange={apply} />
        </section>

        {showHighlights && recentItems.length > 0 && (
          <HighlightStrip
            title={t("Recently added")}
            icon={<Clock className="size-5" />}
            items={recentItems}
            returnState={returnState}
          />
        )}

        {showHighlights && homeDistrict && nearby.state.status === "success" && nearby.state.data.items.length > 0 && (
          <HighlightStrip
            title={`${t("Near you")} · ${placeName(homeDistrict, language)}`}
            icon={<LocateFixed className="size-5" />}
            items={nearby.state.data.items}
            returnState={returnState}
          />
        )}

        <section ref={resultsRef} aria-labelledby="results" className="scroll-mt-24 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="results" className="font-display text-2xl font-semibold">
                {t(filtered ? "Search results" : "Available crops")}
              </h2>
              {data && (
                <p className="text-xs text-muted-foreground">
                  {t(`${data.total} listings`)}
                </p>
              )}
            </div>
            <SortSelect value={query.sort} onChange={apply} />
          </div>

          <ListingResults
            state={listings.state}
            filtered={filtered}
            onRetry={listings.reload}
            onClearFilters={() => setParams(toSearchParams(clearFilters(query)))}
            returnState={returnState}
            footer={
              data && (
                <PaginationBar
                  page={query.page}
                  pages={data.pages}
                  pageSize={data.page_size}
                  total={data.total}
                  onPage={goToPage}
                />
              )
            }
          />
        </section>
      </main>
    </>
  );
}
