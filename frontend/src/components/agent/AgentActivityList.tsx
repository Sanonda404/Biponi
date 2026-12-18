// The district agent's own decisions and replies, newest first (dashboard and activity page).
import { Link } from "react-router-dom";
import { useLanguage } from "../language-context";
import { Pill } from "../admin/AdminKit";
import { formatWhen } from "../../lib/admin-api";
import { activityLabel, activityTarget, activityTone } from "../../lib/agent-format";
import { pickName } from "../../lib/listing-review-format";
import type { AgentActivityItem } from "../../types/districtAgent";

export function ActivityList({ items }: { items: AgentActivityItem[] }) {
  const { t, language } = useLanguage();
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {items.map((item) => {
        const crop = item.crop ? pickName(language, item.crop.en, item.crop.bn) : null;
        return (
          <li key={`${item.kind}-${item.listing_id ?? item.message_id}-${item.at}`}>
            <Link
              to={activityTarget(item)}
              className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <Pill tone={activityTone(item.kind)}>{t(activityLabel(item.kind))}</Pill>
                  <span className="text-xs text-muted-foreground">{formatWhen(item.at, language)}</span>
                </span>
                <span className="mt-1 block truncate text-sm font-medium">
                  {item.farmer_name}
                  {crop ? ` · ${crop}` : ""}
                </span>
                {item.detail && <span className="block truncate text-xs text-muted-foreground">{item.detail}</span>}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
