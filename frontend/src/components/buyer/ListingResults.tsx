import type { ReactNode } from "react";
import { AlertTriangle, PackageOpen, RefreshCw, SearchX } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Skeleton } from "../ui/skeleton";
import type { Resource } from "../../hooks/use-api-resource";
import type { ReturnState } from "../../lib/marketplace-query";
import type { ListingPage } from "../../lib/marketplace-types";
import { ListingCard } from "./ListingCard";

const GRID = "grid items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4";

export function ListingCardSkeleton() {
  return (
    <div className="overflow-hidden rounded-lg border bg-card" aria-hidden="true">
      <Skeleton className="aspect-16/10 w-full rounded-none" />
      <div className="space-y-3 p-4">
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
        <div className="flex justify-between gap-2">
          <Skeleton className="h-6 w-1/3" />
          <Skeleton className="h-5 w-1/4" />
        </div>
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-9 w-full" />
      </div>
    </div>
  );
}

export function ListingGridSkeleton({ count = 8 }: { count?: number }) {
  const { t } = useLanguage();
  return (
    <div role="status" aria-busy="true" aria-label={t("Loading products…")} className={GRID}>
      {Array.from({ length: count }, (_, i) => (
        <ListingCardSkeleton key={i} />
      ))}
    </div>
  );
}

/** Friendly message block for empty and error states. */
export function Notice({
  icon,
  title,
  children,
  action,
  tone = "muted",
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  tone?: "muted" | "error";
}) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className="flex flex-col items-center rounded-lg border border-dashed bg-card px-6 py-12 text-center"
    >
      <span className={tone === "error" ? "text-destructive" : "text-primary/60"}>{icon}</span>
      <h3 className="mt-3 font-display text-xl font-semibold">{title}</h3>
      {children && <div className="mt-2 max-w-md text-sm text-muted-foreground">{children}</div>}
      {action && <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

export function ErrorNotice({
  error,
  onRetry,
  title = "Could not load products",
}: {
  error: Error;
  onRetry: () => void;
  title?: string;
}) {
  const { t } = useLanguage();
  return (
    <Notice
      tone="error"
      icon={<AlertTriangle className="size-10" />}
      title={t(title)}
      action={
        <Button onClick={onRetry}>
          <RefreshCw />
          {t("Try again")}
        </Button>
      }
    >
      {t(error.message)}
    </Notice>
  );
}

export function ListingResults({
  state,
  filtered,
  onRetry,
  onClearFilters,
  returnState,
  footer,
}: {
  state: Resource<ListingPage>;
  /** Whether search or filters are narrowing the results (changes the empty message). */
  filtered: boolean;
  onRetry: () => void;
  onClearFilters: () => void;
  returnState?: ReturnState;
  footer?: ReactNode;
}) {
  const { t } = useLanguage();

  if (state.status === "loading") return <ListingGridSkeleton />;
  if (state.status === "error") return <ErrorNotice error={state.error} onRetry={onRetry} />;

  const { items } = state.data;
  if (items.length === 0) {
    if (filtered || state.data.total > 0) {
      return (
        <Notice
          icon={<SearchX className="size-10" />}
          title={t("No products match your search")}
          action={<Button variant="outline" onClick={onClearFilters}>{t("Clear search and filters")}</Button>}
        >
          {t("Try another crop name, a different category or a wider area.")}
        </Notice>
      );
    }
    return (
      <Notice icon={<PackageOpen className="size-10" />} title={t("No products are listed yet")}>
        {t("When farmers post their harvests, they will appear here. Please check back soon.")}
      </Notice>
    );
  }

  return (
    <div className="space-y-6">
      <div className={GRID} data-testid="listing-grid">
        {items.map((listing) => (
          <ListingCard key={listing.listing_id} listing={listing} returnState={returnState} />
        ))}
      </div>
      {footer}
    </div>
  );
}
