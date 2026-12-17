import { ChevronDown, Trophy } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Skeleton } from "../ui/skeleton";
import { formatDateTime } from "../../lib/trade-format";
import { barWidth, bilingual, formatAmount, RANKING_METRICS, toNumber, UNIT_LABEL } from "../../lib/intelligence-format";
import type { Ranking, RankingMetric } from "../../lib/intelligence-types";

/** Top 5 districts by the chosen measure, ranked by the backend; bars compare with the leader. */
export function DistrictRanking({
  metric,
  onMetric,
  ranking,
  error,
  onRetry,
  windowLabel,
  onPick,
}: {
  metric: RankingMetric;
  onMetric: (metric: RankingMetric) => void;
  ranking: Ranking | null;
  error: string | null;
  onRetry: () => void;
  windowLabel: string;
  onPick: (districtId: number) => void;
}) {
  const { t, language } = useLanguage();
  const info = RANKING_METRICS.find((m) => m.value === metric)!;
  const max = Math.max(0, ...(ranking?.rows ?? []).map((r) => toNumber(r.value)));
  const period =
    metric === "historical" ? (ranking?.period ? `${t("Period")} ${t(ranking.period)}` : "") : t(windowLabel);

  return (
    <section aria-labelledby="ranking-title" className="space-y-3 rounded-lg border bg-card p-4">
      {/* One row at every width: the title and a compact measure picker (it never wraps). */}
      <div className="flex items-center justify-between gap-2">
        <h2 id="ranking-title" className="flex min-w-0 items-center gap-2 font-display text-xl font-semibold">
          <Trophy className="size-5 shrink-0 text-primary" />
          <span className="truncate">{t("Top 5 districts")}</span>
        </h2>
        <label className="relative shrink-0">
          <span className="sr-only">{t("Ranking measure")}</span>
          <select
            value={metric}
            onChange={(event) => onMetric(event.target.value as RankingMetric)}
            className="h-9 max-w-[11.5rem] appearance-none truncate rounded-lg border bg-background py-1 pl-3 pr-8 text-sm font-medium transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11"
          >
            {RANKING_METRICS.map((option) => (
              <option key={option.value} value={option.value}>
                {t(option.label)}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        </label>
      </div>
      <p className="text-xs text-muted-foreground">
        {t(info.hint)}
        {period && ` · ${period}`}
      </p>

      {error ? (
        <div className="space-y-2 text-sm">
          <p className="text-destructive">{t(error)}</p>
          <Button size="sm" variant="outline" onClick={onRetry}>
            {t("Try again")}
          </Button>
        </div>
      ) : !ranking ? (
        <div role="status" aria-label={t("Loading…")} className="space-y-2">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-8 w-full" />
          ))}
        </div>
      ) : !ranking.available ? (
        <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
          {t(
            metric === "historical"
              ? "Official production statistics have not been imported yet, so there is no historical ranking."
              : "No data for this measure yet.",
          )}
        </p>
      ) : ranking.rows.length === 0 ? (
        <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
          {t("No district has any yet for this crop and period.")}
        </p>
      ) : (
        <ol className="space-y-2" aria-label={t(info.label)}>
          {ranking.rows.map((row) => (
            <li key={row.district_id}>
              <button
                type="button"
                onClick={() => onPick(row.district_id)}
                className="group grid w-full grid-cols-[1.75rem_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 rounded-md p-1.5 text-left text-sm transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="flex size-7 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">
                  {t(String(row.rank))}
                </span>
                <span className="truncate font-medium group-hover:underline">{bilingual(row, language)}</span>
                <span className="tabular-nums font-semibold">
                  {t(formatAmount(row.value, row.unit === "orders" ? 0 : 2))} {t(UNIT_LABEL[row.unit])}
                </span>
                <span className="col-span-3 col-start-1 h-2 overflow-hidden rounded-full bg-muted sm:col-span-2 sm:col-start-2">
                  <span
                    className="block h-full rounded-full bg-primary transition-[width] duration-500"
                    style={{ width: `${barWidth(row.value, max)}%` }}
                  />
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {ranking?.available && (
        <p className="text-xs text-muted-foreground">
          {t("Unit")}: {t(UNIT_LABEL[ranking.unit])} · {t("Source")}:{" "}
          {t(metric === "historical" ? "imported official statistics" : "Biponi listings and orders")} · {t("Updated")}{" "}
          {t(formatDateTime(ranking.generated_at))}
        </p>
      )}
    </section>
  );
}
