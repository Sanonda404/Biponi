import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { FlaskConical, Handshake, Inbox, Mail, MessagesSquare } from "lucide-react";
import { useLanguage } from "../language-context";
import { Skeleton } from "../ui/skeleton";
import { cn } from "../../lib/utils";
import type { Resource } from "../../hooks/use-api-resource";
import type { TradeRole, TradeSummary } from "../../lib/trade-types";

function Tile({ to, icon, label, value, highlight }: { to: string; icon: ReactNode; label: string; value: number; highlight?: boolean }) {
  const { t } = useLanguage();
  return (
    <Link
      to={to}
      className={cn(
        "flex min-w-0 items-center gap-3 rounded-lg border bg-card p-3 transition-colors hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        highlight && value > 0 && "border-primary bg-secondary/40",
      )}
    >
      <span className="hidden size-9 shrink-0 items-center justify-center rounded-md bg-secondary text-primary sm:flex">{icon}</span>
      <span className="min-w-0">
        <span className="block font-display text-2xl font-semibold leading-none">{t(String(value))}</span>
        <span className="text-xs text-muted-foreground">{t(label)}</span>
      </span>
    </Link>
  );
}

/** Trade counts at the top of a dashboard (data: GET /api/trade/summary, polled by the caller). */
export function TradeSummaryStrip({ state, role }: { state: Resource<TradeSummary>; role: TradeRole }) {
  const { t } = useLanguage();
  if (state.status === "error") return null; // the dashboard below still works without it
  if (state.status === "loading") {
    return (
      <div role="status" aria-label={t("Loading…")} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-16 w-full" />
        ))}
      </div>
    );
  }
  const s = state.data;
  const base = role === "buyer" ? "" : "/farmer";
  return (
    <section aria-label={t("Your trade")} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Tile to={`${base}/negotiations?status=open`} icon={<Inbox className="size-5" />} label="Offers waiting for you" value={s.offers_awaiting_me} highlight />
      <Tile to={`${base}/negotiations?status=open`} icon={<MessagesSquare className="size-5" />} label="Open negotiations" value={s.open_threads} />
      <Tile to={`${base}/negotiations?status=open`} icon={<Mail className="size-5" />} label="Unread messages" value={s.unread_messages} highlight />
      {role === "buyer" ? (
        <Tile to="/orders" icon={<Handshake className="size-5" />} label="Active orders" value={s.active_orders} />
      ) : (
        <Tile to="/farmer/samples" icon={<FlaskConical className="size-5" />} label="Sample requests" value={s.samples_awaiting_me} highlight />
      )}
    </section>
  );
}
