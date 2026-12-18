import { useLanguage } from "../language-context";
import { formatDateTime } from "../../lib/trade-format";
import { EVENT_LABELS } from "../../lib/seller-verification";
import type { EventOut } from "../../lib/verification-api";
import { VerificationStatusPill } from "./SellerBadge";

const ACTORS: Record<EventOut["actor_role"], string> = {
  applicant: "Applicant",
  agent: "District agent",
  admin: "Administrator",
  system: "Biponi",
};

/**
 * What happened to an application, newest first. `showNotes` shows the agents' internal
 * notes: only agents and admins get them from the server, never the applicant.
 */
export function VerificationHistory({ events, showNotes = false }: { events: EventOut[]; showNotes?: boolean }) {
  const { t } = useLanguage();
  if (events.length === 0) return <p className="text-sm text-muted-foreground">{t("No history yet.")}</p>;
  return (
    <ol className="space-y-3 border-l pl-4">
      {events.map((event, index) => (
        <li key={`${event.created_at}-${index}`} className="relative space-y-1">
          <span className="absolute -left-[21px] top-1.5 size-2.5 rounded-full bg-primary/70" aria-hidden />
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
            {t(EVENT_LABELS[event.action] ?? event.action)}
            {event.to_status && event.to_status !== event.from_status && <VerificationStatusPill status={event.to_status} />}
          </p>
          <p className="text-xs text-muted-foreground">
            {t(ACTORS[event.actor_role])}
            {event.actor_name ? ` · ${event.actor_name}` : ""} · {t(formatDateTime(event.created_at))}
          </p>
          {event.message && <p className="whitespace-pre-line text-sm">{event.message}</p>}
          {showNotes && event.note && (
            <p className="whitespace-pre-line rounded bg-muted px-2 py-1 text-xs">
              <span className="font-semibold">{t("Internal note")}:</span> {event.note}
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}
