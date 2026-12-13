import { ChevronRight, Home } from "lucide-react";
import { useLanguage } from "../language-context";
import { cn } from "../../lib/utils";
import { formatAmount, legendRows, NO_DATA_COLOR, type Scale } from "../../lib/intelligence-format";
import type { AdminView, MapMode, SatelliteView } from "../../lib/intelligence-types";

/** A row of mutually exclusive buttons (radio group). */
export function Segmented<V extends string>({
  label,
  value,
  options,
  onChange,
  size = "md",
}: {
  label: string;
  value: V;
  options: readonly { value: V; label: string }[];
  onChange: (value: V) => void;
  size?: "sm" | "md";
}) {
  const { t } = useLanguage();
  return (
    <div role="radiogroup" aria-label={t(label)} className="inline-flex max-w-full flex-wrap rounded-lg border bg-muted/50 p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          onClick={() => onChange(option.value)}
          className={cn(
            "rounded-md font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            size === "sm" ? "px-2.5 py-1 text-xs" : "px-3 py-1.5 text-sm",
            option.value === value ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {t(option.label)}
        </button>
      ))}
    </div>
  );
}

export interface Crumb {
  key: string;
  label: string;
  onClick: (() => void) | null;
}

export function MapBreadcrumbs({ crumbs }: { crumbs: Crumb[] }) {
  const { t } = useLanguage();
  return (
    <nav aria-label={t("Map location")} className="min-w-0">
      <ol className="flex flex-wrap items-center gap-1 text-sm">
        {crumbs.map((crumb, index) => (
          <li key={crumb.key} className="flex min-w-0 items-center gap-1">
            {index > 0 && <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
            {crumb.onClick ? (
              <button
                type="button"
                onClick={crumb.onClick}
                className="flex items-center gap-1 truncate rounded px-1 font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {index === 0 && <Home className="size-3.5" aria-hidden />}
                {crumb.label}
              </button>
            ) : (
              <span aria-current="location" className="flex items-center gap-1 truncate px-1 font-semibold">
                {index === 0 && <Home className="size-3.5" aria-hidden />}
                {crumb.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/**
 * The key for what the map shows: colour classes with their units, the trade circles, the
 * unlinked-boundary pattern, the period and the sources.
 */
export function MapLegend({
  mode,
  view,
  availabilityScale,
  tradeScale,
  unitLabel,
  windowLabel,
  imagery,
  unmatched,
}: {
  mode: MapMode;
  view: AdminView | SatelliteView;
  availabilityScale: Scale;
  tradeScale: Scale;
  unitLabel: string;
  windowLabel: string;
  imagery: string;
  unmatched: number;
}) {
  const { t } = useLanguage();
  const showAvailability = view === "availability" || view === "combined";
  const showTrades = view === "trades";
  const row = (from: number, to: number | null) =>
    to === null ? t("None") : `${t(formatAmount(from === 0 ? 0 : from, 0))}–${t(formatAmount(to, 0))}`;

  return (
    <div className="space-y-3 rounded-lg border bg-card p-3 text-xs" aria-label={t("Map legend")}>
      {showAvailability && (
        <figure>
          <figcaption className="mb-1.5 font-semibold">
            {t("Available now")} ({t(unitLabel)})
          </figcaption>
          <ul className="grid grid-cols-2 gap-x-3 gap-y-1">
            {legendRows(availabilityScale).map((r) => (
              <li key={r.color} className="flex items-center gap-1.5">
                <span className="inline-block size-3.5 shrink-0 rounded-sm border" style={{ background: r.color }} />
                {r.to === null ? t("None") : row(r.from, r.to)}
              </li>
            ))}
          </ul>
        </figure>
      )}
      {showTrades && (
        <figure>
          <figcaption className="mb-1.5 font-semibold">
            {t("Trades (orders)")} · {t(windowLabel)}
          </figcaption>
          <ul className="grid grid-cols-2 gap-x-3 gap-y-1">
            {legendRows(tradeScale).map((r) => (
              <li key={r.color} className="flex items-center gap-1.5">
                <span className="inline-block size-3.5 shrink-0 rounded-sm border" style={{ background: r.color }} />
                {r.to === null ? t("None") : row(r.from, r.to)}
              </li>
            ))}
          </ul>
        </figure>
      )}
      {view === "combined" && (
        <p className="flex items-center gap-1.5">
          <span className="inline-block size-3.5 shrink-0 rounded-full border-2 border-white bg-green-700" />
          {t("Circle size: number of trades")} · {t(windowLabel)}
        </p>
      )}
      {view === "explore" && <p>{t("Boundaries only. Choose an overlay to colour areas by marketplace data.")}</p>}
      {unmatched > 0 && (
        <p className="flex items-center gap-1.5">
          <span className="inline-block size-3.5 shrink-0 rounded-sm border border-dashed" style={{ background: NO_DATA_COLOR }} />
          {t("Boundary not linked to a Biponi area")} ({t(String(unmatched))})
        </p>
      )}
      <p className="text-muted-foreground">
        {t("Data: Biponi listings and orders (live).")} {t("Boundaries: geoBoundaries (BBS / OCHA).")}
        {mode === "satellite" && (
          <>
            {" "}
            {t("Imagery")}: {imagery}. {t("Imagery shows the ground only; it does not identify crops.")}
          </>
        )}
      </p>
    </div>
  );
}
