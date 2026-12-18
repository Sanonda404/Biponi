// /agent/activity — what the district agent has done: the crop posts they approved or rejected
// and the help requests they answered, newest first (GET /api/district-agents/activity).
import { useState } from "react";
import { Activity, RefreshCw } from "lucide-react";
import { useLanguage } from "../../components/language-context";
import { PageHeader } from "../../components/kit/PageHeader";
import { EmptyState, ErrorState, SkeletonRows } from "../../components/kit/States";
import { SegmentedControl } from "../../components/kit/SegmentedControl";
import { ActivityList } from "../../components/agent/AgentActivityList";
import { Button } from "../../components/ui/button";
import { useLiveResource } from "../../hooks/use-live-resource";
import { districtAgentApi } from "../../api/districtAgentApi";
import type { AgentActivityItem } from "../../types/districtAgent";

type Kind = "all" | "reviews" | "help";

function matches(item: AgentActivityItem, kind: Kind): boolean {
  if (kind === "reviews") return item.kind !== "help_replied";
  if (kind === "help") return item.kind === "help_replied";
  return true;
}

export function AgentActivityPage() {
  const { t } = useLanguage();
  const [kind, setKind] = useState<Kind>("all");
  const activity = useLiveResource("agent-activity", (signal) => districtAgentApi.activity(100, signal));
  const rows = activity.state.status === "success" ? activity.state.data.filter((item) => matches(item, kind)) : [];

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-5 sm:px-6 sm:py-8 lg:px-8">
      <PageHeader
        eyebrow={t("District agent")}
        title={t("My Activity")}
        description={t("The product posts you reviewed and the help requests you answered.")}
        actions={
          <Button type="button" variant="outline" size="sm" onClick={activity.reload}>
            <RefreshCw aria-hidden />
            {t("Refresh")}
          </Button>
        }
      />
      <SegmentedControl<Kind>
        label={t("Show")}
        value={kind}
        onChange={setKind}
        options={[
          { value: "all", label: t("All") },
          { value: "reviews", label: t("Post reviews") },
          { value: "help", label: t("Help replies") },
        ]}
      />
      {activity.state.status === "loading" ? (
        <SkeletonRows rows={5} />
      ) : activity.state.status === "error" ? (
        <ErrorState message={activity.state.error.message} onRetry={activity.reload} />
      ) : rows.length === 0 ? (
        <EmptyState icon={<Activity />} title="No activity yet" body="Your reviews and replies appear here." />
      ) : (
        <ActivityList items={rows} />
      )}
    </div>
  );
}
