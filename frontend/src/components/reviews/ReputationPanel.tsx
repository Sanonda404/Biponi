// Reputation summary plus the review list for one person, and a dialog that opens it from
// anywhere a person appears (listing, order, delivery, transport offer).
import { useState } from "react";
import { MessageSquareText } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "../ui/dialog";
import { ErrorNotice } from "../buyer/ListingResults";
import { useLiveResource } from "../../hooks/use-live-resource";
import { reviewApi, subjectKey } from "../../lib/review-api";
import { reviewCountLabel } from "../../lib/review-format";
import type { ReputationSubject, ReviewListQuery } from "../../lib/review-types";
import { ReputationSummary, ReputationSummarySkeleton } from "./ReputationSummary";
import { ReviewList } from "./ReviewList";

export function ReputationPanel({ subject }: { subject: ReputationSubject }) {
  const [query, setQuery] = useState<ReviewListQuery>({ sort: "newest", page: 1 });
  const reputation = useLiveResource(subjectKey(subject), (signal) => reviewApi.reputation(subject, signal));

  if (reputation.state.status === "loading") return <ReputationSummarySkeleton />;
  if (reputation.state.status === "error") {
    return <ErrorNotice error={reputation.state.error} onRetry={reputation.reload} title="Could not load reviews" />;
  }
  const data = reputation.state.data;
  return (
    <div className="space-y-4">
      <ReputationSummary
        reputation={data}
        activeStars={query.stars ?? null}
        onStars={(stars) => setQuery({ ...query, stars, page: 1 })}
      />
      <ReviewList subject={subject} role={data.role} query={query} onQuery={setQuery} />
    </div>
  );
}

/** "See reviews" button for a person, opening their reputation in a dialog. */
export function ReputationDialog({
  subject,
  name,
  count,
  label = "See reviews",
}: {
  subject: ReputationSubject;
  name: string;
  count?: number;
  label?: string;
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="link" size="sm" className="h-auto px-0 py-0 text-xs">
          <MessageSquareText />
          {count !== undefined && count > 0 ? t(reviewCountLabel(count)) : t(label)}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogTitle>
          {t("Reviews")} · {name}
        </DialogTitle>
        <DialogDescription className="sr-only">{t("Reputation and reviews from completed transactions")}</DialogDescription>
        {open && <ReputationPanel subject={subject} />}
      </DialogContent>
    </Dialog>
  );
}
