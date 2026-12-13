import { Link, useLocation, useParams } from "react-router-dom";
import { ArrowLeft, SearchX } from "lucide-react";
import { Button } from "../components/ui/button";
import { useLanguage } from "../components/language-context";
import { BuyerShell } from "../components/buyer/BuyerShell";
import { ListingDetailSkeleton, ListingDetailView } from "../components/buyer/ListingDetailView";
import { ErrorNotice, Notice } from "../components/buyer/ListingResults";
import { BuyerTradeActions } from "../components/buyer/BuyerTradeActions";
import { useApiResource } from "../hooks/use-api-resource";
import { ApiError } from "../lib/api";
import { marketplaceApi } from "../lib/marketplace-api";
import { backToMarketplace, isListingId } from "../lib/marketplace-query";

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

/** /listings/:listingId — full details of one available listing (buyers only). */
export function ListingDetailPage() {
  const { t } = useLanguage();
  const { listingId } = useParams();
  const location = useLocation();
  // Return to the exact search, filters and page the buyer came from.
  const back = backToMarketplace(location.state);
  const valid = isListingId(listingId);

  const { state, reload } = useApiResource(valid ? listingId : null, (signal) =>
    marketplaceApi.listing(listingId ?? "", signal),
  );

  let content;
  if (!valid) content = <NotFound back={back} />;
  else if (state.status === "loading") content = <ListingDetailSkeleton />;
  else if (state.status === "error") {
    const missing = state.error instanceof ApiError && (state.error.status === 404 || state.error.status === 422);
    content = missing ? (
      <NotFound back={back} />
    ) : (
      <ErrorNotice error={state.error} onRetry={reload} title="Could not load this listing" />
    );
  } else content = <ListingDetailView listing={state.data} actions={<BuyerTradeActions listing={state.data} />} />;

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
