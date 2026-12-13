import { useMemo } from "react";
import { BookOpen, ExternalLink } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useLanguage } from "../language-context";
import { Skeleton } from "../ui/skeleton";
import { bilingual, formatAmount, toNumber } from "../../lib/intelligence-format";
import type { Historical } from "../../lib/intelligence-types";

const SHOWN = 10;

/**
 * Official production statistics imported with the validated pipeline (tonnes per district),
 * with their sources. Says plainly when none have been imported: nothing is estimated.
 */
export function HistoricalPanel({
  historical,
  error,
  cropChosen,
  onPeriod,
}: {
  historical: Historical | null;
  error: string | null;
  cropChosen: boolean;
  onPeriod: (period: string) => void;
}) {
  const { t, language } = useLanguage();
  const data = useMemo(
    () =>
      [...(historical?.rows ?? [])]
        .sort((a, b) => toNumber(b.production_tonnes) - toNumber(a.production_tonnes))
        .slice(0, SHOWN)
        .map((row) => ({ name: bilingual(row, language), tonnes: toNumber(row.production_tonnes) })),
    [historical, language],
  );

  return (
    <section aria-labelledby="historical-title" className="space-y-3 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="historical-title" className="flex items-center gap-2 font-display text-xl font-semibold">
          <BookOpen className="size-5 text-primary" />
          {t("Official production statistics")}
        </h2>
        {historical && historical.periods.length > 1 && (
          <label className="flex items-center gap-2 text-sm">
            {t("Period")}
            <select
              value={historical.period ?? ""}
              onChange={(event) => onPeriod(event.target.value)}
              className="rounded-md border bg-background px-2 py-1 text-sm"
            >
              {historical.periods.map((p) => (
                <option key={p} value={p}>
                  {t(p)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {!cropChosen ? (
        <p className="text-sm text-muted-foreground">{t("Choose a crop to see official production figures.")}</p>
      ) : error ? (
        <p className="text-sm text-destructive">{t(error)}</p>
      ) : !historical ? (
        <Skeleton className="h-48 w-full" />
      ) : !historical.available ? (
        <div className="space-y-1 rounded-md border border-dashed p-4 text-sm">
          <p className="font-medium">{t("Not available yet")}</p>
          <p className="text-muted-foreground">
            {t(
              "No verified official dataset (BBS or DAE) has been imported for this crop. Biponi does not estimate production figures; they appear here once an administrator imports a published dataset.",
            )}
          </p>
        </div>
      ) : (
        <>
          <figure>
            <figcaption className="mb-2 text-xs text-muted-foreground">
              {t("Production by district (tonnes)")} · {t(historical.period ?? "")}
              {historical.season && historical.season !== "all" && ` · ${t(historical.season)}`}
              {historical.rows.length > SHOWN && ` · ${t("top 10 shown")}`}
            </figcaption>
            <div className="h-64 w-full" role="img" aria-label={t("Production by district (tonnes)")}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data} layout="vertical" margin={{ left: 8, right: 16, top: 4, bottom: 4 }}>
                  <CartesianGrid horizontal={false} strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis
                    type="number"
                    tickFormatter={(v: number) => t(formatAmount(v, 0))}
                    stroke="var(--muted-foreground)"
                    fontSize={11}
                  />
                  <YAxis type="category" dataKey="name" width={110} stroke="var(--muted-foreground)" fontSize={11} />
                  <Tooltip
                    formatter={(v) => [`${t(formatAmount(Number(v)))} ${t("tonnes")}`, t("Production")]}
                    contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 8 }}
                    labelStyle={{ color: "var(--popover-foreground)" }}
                  />
                  <Bar dataKey="tonnes" fill="var(--primary)" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </figure>
          <div className="space-y-1 text-xs text-muted-foreground">
            {historical.sources.map((source) => (
              <p key={source.source_key}>
                {t("Source")}: {source.publisher}, “{source.title}” ({t(String(source.publication_year))}),{" "}
                {t("reference period")} {t(source.reference_period)}
                {source.license && ` · ${source.license}`}
                {source.url && (
                  <>
                    {" · "}
                    <a href={source.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-primary hover:underline">
                      {t("Publication")}
                      <ExternalLink className="size-3" />
                    </a>
                  </>
                )}
              </p>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
