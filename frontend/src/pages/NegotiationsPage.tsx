import { Link, useSearchParams } from "react-router-dom";
import { MessagesSquare } from "lucide-react";
import { useLanguage } from "../components/language-context";
import { Button } from "../components/ui/button";
import { ErrorNotice, Notice } from "../components/buyer/ListingResults";
import { PaginationBar } from "../components/buyer/PaginationBar";
import { ThreadListItem } from "../components/trade/TradeListItems";
import {
  StatusChips,
  TradePageFrame,
} from "../components/trade/TradePageFrame";
import { Skeleton } from "../components/ui/skeleton";
import { useAuth } from "../hooks/use-auth";
import { useLiveResource } from "../hooks/use-live-resource";
import { tradeApi } from "../lib/trade-api";
import { THREAD_TABS, listParams, listSearch } from "../lib/trade-format";
import type { ThreadStatus } from "../lib/trade-types";

const EMPTY_BUYER: Record<ThreadStatus, string> = {
  open: "You have no open negotiations. Make an offer on a listing to start one.",
  agreed: "No agreed negotiations yet.",
  closed: "No closed negotiations.",
  expired: "No expired negotiations.",
};

const EMPTY_FARMER: Record<ThreadStatus, string> = {
  open: "You have no open buyer negotiations on your listings yet.",
  agreed: "No agreed negotiations yet.",
  closed: "No closed negotiations.",
  expired: "No expired negotiations.",
};

/** /negotiations — negotiations for both farmers and buyers in list view. */
export function NegotiationsPage() {
  const { t } = useLanguage();
  const { state: authState } = useAuth();
  const [params, setParams] = useSearchParams();

  const isFarmer =
    authState.status === "authenticated" && authState.user.role === "farmer";

  const { status, page } = listParams<ThreadStatus>(
    params,
    THREAD_TABS.map((tab) => tab.value),
    "open",
  );

  const list = useLiveResource(
    `${status}:${page}`,
    (signal) => tradeApi.negotiations({ status, page }, signal),
    { pollMs: 60_000 },
  );

  const emptyMessage = isFarmer
    ? EMPTY_FARMER[status ?? "open"]
    : EMPTY_BUYER[status ?? "open"];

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
        aria-label={t("Loading negotiations…")}
        className="space-y-3"
      >
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-28 w-full" />
        ))}
      </div>
    );
  } else if (list.state.status === "error") {
    content = (
      <ErrorNotice
        error={list.state.error}
        onRetry={list.reload}
        title="Could not load your negotiations"
      />
    );
  } else if (list.state.data.items.length === 0) {
    content = (
      <Notice
        icon={<MessagesSquare className="size-10" />}
        title={t("Nothing here yet")}
        action={emptyAction}
      >
        {t(emptyMessage)}
      </Notice>
    );
  } else {
    const data = list.state.data;
    content = (
      <>
        <ul className="space-y-3">
          {data.items.map((thread) => (
            <li key={thread.thread_id}>
              <ThreadListItem thread={thread} />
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
      title="My negotiations"
      back={
        isFarmer
          ? { to: "/farmer-dashboard", label: "Back to dashboard" }
          : undefined
      }
    >
      <StatusChips
        label="Negotiation status"
        options={THREAD_TABS}
        value={status}
        onChange={(value) => setParams(listSearch(value, 1))}
      />
      {content}
    </TradePageFrame>
  );
}