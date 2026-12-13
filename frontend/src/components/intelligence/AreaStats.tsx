import type { ReactNode } from "react";
import { Ban, Boxes, Handshake, MapPinOff, PackageCheck, Users } from "lucide-react";
import { useLanguage } from "../language-context";
import { Skeleton } from "../ui/skeleton";
import { cn } from "../../lib/utils";
import { formatDateTime } from "../../lib/trade-format";
import {
  availabilityFor,
  bilingual,
  formatAmount,
  formatUnitAmount,
  LEVEL_LABELS,
  tradeQuantityFor,
} from "../../lib/intelligence-format";
import type { AreaStat, AvailabilityStat, Level, Overview, TradeStat } from "../../lib/intelligence-types";
import type { SellingUnit } from "../../lib/marketplace-types";

function Stat({ icon, label, value, note }: { icon: ReactNode; label: string; value: string; note?: string }) {
  const { t } = useLanguage();
  return (
    <div className="fade-up rounded-lg border bg-card p-3.5">
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        {icon}
        {t(label)}
      </p>
      <p className="mt-1 font-display text-2xl font-semibold tabular-nums">{t(value)}</p>
      {note && <p className="mt-0.5 text-xs text-muted-foreground">{t(note)}</p>}
    </div>
  );
}

/** "1,250 kg · 3 listings · 2 farmers" for each selling unit (kg and pieces stay separate). */
function AvailabilityLines({ rows }: { rows: AvailabilityStat[] }) {
  const { t } = useLanguage();
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{t("Nothing available right now")}</p>;
  return (
    <ul className="space-y-1">
      {rows.map((row) => (
        <li key={row.unit} className="text-sm">
          <strong className="tabular-nums">{t(formatUnitAmount(row.quantity, row.unit))}</strong>{" "}
          <span className="text-muted-foreground">
            · {t(`${row.listings} ${row.listings === 1 ? "listing" : "listings"}`)} ·{" "}
            {t(`${row.farmers} ${row.farmers === 1 ? "farmer" : "farmers"}`)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function TradeLines({ trades }: { trades: TradeStat }) {
  const { t } = useLanguage();
  if (trades.orders === 0) return <p className="text-sm text-muted-foreground">{t("No trades in this period")}</p>;
  return (
    <div className="space-y-1 text-sm">
      <p>
        <strong className="tabular-nums">{t(String(trades.orders))}</strong> {t(trades.orders === 1 ? "order" : "orders")}
        <span className="text-muted-foreground">
          {" "}
          · {t("in progress")} {t(String(trades.active))} · {t("completed")} {t(String(trades.completed))}
          {trades.disputed > 0 && ` · ${t("disputed")} ${t(String(trades.disputed))}`}
        </span>
      </p>
      {trades.quantities.map((q) => (
        <p key={q.unit} className="tabular-nums text-muted-foreground">
          {t("Traded")}: {t(formatUnitAmount(q.quantity, q.unit))}
        </p>
      ))}
    </div>
  );
}

/** National (or all-crop) totals: what can be bought now, and trades in the chosen period. */
export function AnalyticsCards({ overview, unit, windowLabel }: { overview: Overview | null; unit: SellingUnit; windowLabel: string }) {
  const { t } = useLanguage();
  if (!overview) {
    return (
      <div role="status" aria-label={t("Loading…")} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-24 w-full" />
        ))}
      </div>
    );
  }
  const available = availabilityFor(overview.availability, unit);
  return (
    <section aria-label={t("Summary")} className="space-y-2">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          icon={<Boxes className="size-3.5" />}
          label="Available now"
          value={formatUnitAmount(available?.quantity ?? 0, unit)}
          note={`${available?.listings ?? 0} listings · ${available?.farmers ?? 0} farmers`}
        />
        <Stat
          icon={<Handshake className="size-3.5" />}
          label="Trades"
          value={formatAmount(overview.trades.orders, 0)}
          note={`${windowLabel} · ${formatUnitAmount(tradeQuantityFor(overview, unit), unit)}`}
        />
        <Stat
          icon={<PackageCheck className="size-3.5" />}
          label="Completed / in progress"
          value={`${overview.trades.completed} / ${overview.trades.active}`}
          note={overview.trades.disputed ? `${overview.trades.disputed} disputed` : undefined}
        />
        <Stat
          icon={<Users className="size-3.5" />}
          label="Districts with stock"
          value={formatAmount(overview.districts_with_stock, 0)}
          note="of 64 districts"
        />
      </div>
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="flex items-center gap-1">
          <Ban className="size-3.5" />
          {t("Cancelled orders (not counted)")}: {t(String(overview.cancelled_orders))}
        </span>
        {overview.unlocated_listings > 0 && (
          <span className="flex items-center gap-1">
            <MapPinOff className="size-3.5" />
            {t("Listings without a location (in totals, not on the map)")}: {t(String(overview.unlocated_listings))}
          </span>
        )}
        {overview.availability
          .filter((a) => a.unit !== unit)
          .map((a) => (
            <span key={a.unit}>
              {t("Also sold by the piece")}: {t(formatUnitAmount(a.quantity, a.unit))}
            </span>
          ))}
        <span>
          {t("Updated")} {t(formatDateTime(overview.generated_at))}
        </span>
      </p>
    </section>
  );
}

/** Details of the selected area: names in both languages, availability per unit, trades. */
export function AreaInfoPanel({
  level,
  area,
  name,
  loading,
  windowLabel,
  onClear,
}: {
  level: Level;
  area: AreaStat | null;
  name: { name_en: string; name_bn: string } | null;
  loading: boolean;
  windowLabel: string;
  onClear: () => void;
}) {
  const { t, language } = useLanguage();
  const shown = area ?? name;
  return (
    <section aria-live="polite" aria-label={t("Selected area")} className="fade-up space-y-3 rounded-lg border bg-card p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t(LEVEL_LABELS[level])}</p>
          <h3 className="truncate font-display text-xl font-semibold">{shown ? bilingual(shown, language) : "…"}</h3>
          {shown && <p className="truncate text-sm text-muted-foreground">{language === "bn" ? shown.name_en : shown.name_bn}</p>}
        </div>
        <button type="button" onClick={onClear} className="shrink-0 text-xs font-medium text-primary hover:underline">
          {t("Clear")}
        </button>
      </div>
      {loading ? (
        <div className="space-y-2">
          <Skeleton className="h-5 w-3/4" />
          <Skeleton className="h-5 w-1/2" />
        </div>
      ) : (
        <>
          <div>
            <h4 className="mb-1 text-xs font-semibold text-muted-foreground">{t("Available now")}</h4>
            <AvailabilityLines rows={area?.availability ?? []} />
          </div>
          <div>
            <h4 className="mb-1 text-xs font-semibold text-muted-foreground">
              {t("Trades")} · {t(windowLabel)}
            </h4>
            <TradeLines trades={area?.trades ?? { orders: 0, active: 0, completed: 0, disputed: 0, quantities: [] }} />
          </div>
        </>
      )}
    </section>
  );
}

export interface AreaListRow {
  key: string;
  id: number;
  name_en: string;
  name_bn: string;
  availability: number;
  orders: number;
  onMap: boolean;
}

/**
 * Every area at the level shown, with its figures: the keyboard and screen-reader way to
 * choose one, and the only place an area without a linked boundary appears.
 */
export function AreaList({
  rows,
  level,
  unitLabel,
  selectedId,
  onSelect,
  loading,
}: {
  rows: AreaListRow[];
  level: Level;
  unitLabel: string;
  selectedId: number | null;
  onSelect: (row: AreaListRow) => void;
  loading: boolean;
}) {
  const { t, language } = useLanguage();
  if (loading) {
    return (
      <div role="status" aria-label={t("Loading…")} className="space-y-1.5">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-9 w-full" />
        ))}
      </div>
    );
  }
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{t("No areas to show")}</p>;
  return (
    <div className="rounded-lg border bg-card">
      <div className="flex items-center justify-between border-b px-3 py-2 text-xs font-semibold text-muted-foreground">
        <span>{t(LEVEL_LABELS[level])}</span>
        <span>
          {t("Available")} ({t(unitLabel)}) · {t("Trades")}
        </span>
      </div>
      <ul className="max-h-80 divide-y overflow-y-auto xl:max-h-[calc(100vh-17rem)]">
        {rows.map((row) => (
          <li key={row.key}>
            <button
              type="button"
              aria-pressed={row.id === selectedId}
              onClick={() => onSelect(row)}
              className={cn(
                "flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-muted/60 focus-visible:bg-muted focus-visible:outline-none",
                row.id === selectedId && "bg-primary/10 font-medium",
              )}
            >
              <span className="min-w-0 truncate">
                {bilingual(row, language)}
                {!row.onMap && (
                  <span className="ml-1.5 text-xs text-muted-foreground" title={t("No boundary linked on the map")}>
                    ({t("not on map")})
                  </span>
                )}
              </span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {t(formatAmount(row.availability, 0))} · {t(String(row.orders))}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
