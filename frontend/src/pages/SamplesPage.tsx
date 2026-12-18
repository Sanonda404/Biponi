import { Link, useSearchParams } from "react-router-dom";
import { FlaskConical } from "lucide-react";
import { useLanguage } from "../components/language-context";
import { Button } from "../components/ui/button";
import { ErrorNotice, Notice } from "../components/buyer/ListingResults";
import { PaginationBar } from "../components/buyer/PaginationBar";
import { SampleCard } from "../components/trade/SampleCard";
import { StatusChips, TradePageFrame } from "../components/trade/TradePageFrame";
import { Skeleton } from "../components/ui/skeleton";
import { useAuth } from "../hooks/use-auth";
import { useLiveResource } from "../hooks/use-live-resource";
import { tradeApi } from "../lib/trade-api";
import { SAMPLE_FILTERS, listParams, listSearch } from "../lib/trade-format";
import type { SampleStatus } from "../lib/trade-types";

/** /samples — sample requests for both farmers and buyers. */
export function SamplesPage() {
  const { t } = useLanguage();
  const { state: authState } = useAuth();
  const [params, setParams] = useSearchParams();

  const isFarmer =
    authState.status === "authenticated" && authState.user.role === "farmer";

  const { status, page } = listParams<SampleStatus>(
    params,
    SAMPLE_FILTERS.map((f) => f.value),
    null,
  );
  const list = useLiveResource(
    `${status}:${page}`,
    (signal) => tradeApi.samples({ status, page }, signal),
    { pollMs: 60_000 },
  );

  const emptyDescription = isFarmer
    ? "When buyers request sample trials on your crop listings, they will appear here so you can approve or fulfill them."
    : "Ask a farmer for a small sample from any listing page to check the quality first.";

  const emptyAction = isFarmer ? (
    <Button asChild>
      <Link to="/listings">{t("View my listings")}</Link>
    </Button>
  ) : (
    <Button asChild>
      <Link to="/">{t("Browse products")}</Link>
    </Button>
  );

  let content;
  if (list.state.status === "loading") {
    content = (
      <div
        role="status"
        aria-label={t("Loading sample requests…")}
        className="grid gap-3 md:grid-cols-2"
      >
        {Array.from({ length: 2 }, (_, i) => (
          <Skeleton key={i} className="h-40 w-full" />
        ))}
      </div>
    );
  } else if (list.state.status === "error") {
    content = (
      <ErrorNotice
        error={list.state.error}
        onRetry={list.reload}
        title="Could not load your sample requests"
      />
    );
  } else if (list.state.data.items.length === 0) {
    content = (
      <Notice
        icon={<FlaskConical className="size-10" />}
        title={t("No sample requests")}
        action={emptyAction}
      >
        {t(emptyDescription)}
      </Notice>
    );
  } else {
    const data = list.state.data;
    content = (
      <>
        <ul className="grid gap-3 md:grid-cols-2">
          {data.items.map((sample) => (
            <li key={sample.sample_id}>
              <SampleCard
                sample={sample}
                onChange={list.refresh}
                onConflict={list.refresh}
              />
            </li>
          ))}
        </ul>
        <PaginationBar
          page={data.page}
          pages={data.pages}
          pageSize={data.page_size}
          total={data.total}
          onPage={(next) => setParams(listSearch(status, next))}
        />
      </>
    );
  }

  return (
    <TradePageFrame
      title={isFarmer ? "Sample requests" : "My sample requests"}
      back={
        isFarmer
          ? { to: "/farmer-dashboard", label: "Back to dashboard" }
          : undefined
      }
    >
      <StatusChips
        label="Sample status"
        options={SAMPLE_FILTERS}
        value={status}
        onChange={(value) => setParams(listSearch(value, 1))}
      />
      {content}
    </TradePageFrame>
  );
}