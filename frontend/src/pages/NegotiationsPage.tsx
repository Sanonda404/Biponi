import { Link, useSearchParams } from "react-router-dom";
import { BellRing, Mail, MessagesSquare } from "lucide-react";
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
import { cropName } from "../lib/marketplace-query";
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
  const { t, language } = useLanguage();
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

  // What the menu badge counts (unread messages + offers waiting for my answer), across every
  // status tab: listed first, each linking straight to its conversation.
  const attention = useLiveResource(
    "attention",
    (signal) => tradeApi.negotiations({ page_size: 48 }, signal),
    { pollMs: 60_000 },
  );
  const needsMe =
    attention.state.status === "success"
      ? attention.state.data.items.filter((th) => th.unread_count > 0 || th.permissions.can_accept)
      : [];

  const emptyMessage = isFarmer
    ? EMPTY_FARMER[status ?? "open"]
    : EMPTY_BUYER[status ?? "open"];

  const emptyAction = isFarmer ? (
    <Button asChild>
      <Link to="/listings">{t("View my listings")}</Link>
    </Button>
  ) : (
    <Button asChild>
      <Link to="/">{t("Browse crops")}</Link>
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
      {needsMe.length > 0 && (
        <section
          aria-labelledby="needs-you"
          className="space-y-2 rounded-xl border border-primary/40 bg-primary/5 p-3 sm:p-4"
        >
          <h2 id="needs-you" className="flex items-center gap-2 text-sm font-semibold text-primary">
            <BellRing className="size-4" aria-hidden />
            {t("Needs your attention")} ({t(String(needsMe.length))})
          </h2>
          <ul className="space-y-1.5">
            {needsMe.map((th) => (
              <li key={th.thread_id}>
                <Link
                  to={`/negotiations/${th.thread_id}`}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border bg-card px-3 py-2 text-sm hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="min-w-0 flex-1 truncate font-semibold">
                    {cropName(th.listing.crop, language)} · {th.counterparty.full_name}
                  </span>
                  {th.permissions.can_accept && (
                    <span className="rounded-full bg-clay px-2 py-0.5 text-xs font-semibold text-clay-foreground">
                      {t("Waiting for your answer")}
                    </span>
                  )}
                  {th.unread_count > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground">
                      <Mail className="size-3" aria-hidden />
                      {t(String(th.unread_count))} {t(th.unread_count === 1 ? "new message" : "new messages")}
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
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