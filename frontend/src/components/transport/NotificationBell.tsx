import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bell, CheckCheck } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { cn } from "../../lib/utils";
import { useLiveResource } from "../../hooks/use-live-resource";
import { badgeCount, formatDateTime } from "../../lib/trade-format";
import { transportApi } from "../../lib/transport-api";
import { notificationTarget } from "../../lib/transport-format";
import type { Notification } from "../../lib/transport-types";
import { useAuth } from "../../hooks/use-auth";

/** The signed-in user's in-app notifications, refreshed every minute. */
export function NotificationBell() {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const { state: auth } = useAuth();
  const role = auth.status === "authenticated" ? auth.user.role : null;
  const [open, setOpen] = useState(false);
  const feed = useLiveResource("notifications", (signal) => transportApi.notifications({ page_size: 10 }, signal), {
    pollMs: 60_000,
  });
  const data = feed.state.status === "success" ? feed.state.data : null;
  const unread = badgeCount(data?.unread ?? 0);

  async function openNote(note: Notification) {
    setOpen(false);
    if (!note.read_at) {
      try {
        await transportApi.markRead(note.notification_id);
      } catch {
        // The notification stays unread; opening its page still works.
      }
      feed.refresh();
    }
    const target = notificationTarget(note, role);
    if (target) navigate(target);
  }

  async function readAll() {
    try {
      await transportApi.markAllRead();
    } finally {
      feed.refresh();
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" aria-label={t("Notifications")} className="relative px-2.5">
          <Bell />
          {unread && (
            <span className="absolute right-0.5 top-0.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] font-semibold leading-4 text-primary-foreground">
              {t(unread)}
              <span className="sr-only"> {t("unread")}</span>
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} collisionPadding={8} className="w-80 max-w-[calc(100vw-1rem)] p-2" aria-label={t("Notifications")}>
          <div className="flex items-center justify-between px-2 py-1">
            <span className="text-sm font-semibold">{t("Notifications")}</span>
            {data && data.unread > 0 && (
              <Button variant="ghost" size="sm" onClick={readAll}>
                <CheckCheck />
                {t("Mark all read")}
              </Button>
            )}
          </div>
          {feed.state.status === "loading" && <p className="px-2 py-3 text-sm text-muted-foreground">{t("Loading…")}</p>}
          {feed.state.status === "error" && <p className="px-2 py-3 text-sm text-destructive">{t(feed.state.error.message)}</p>}
          {data && data.items.length === 0 && <p className="px-2 py-3 text-sm text-muted-foreground">{t("No notifications yet.")}</p>}
          <ul className="max-h-96 overflow-y-auto">
            {data?.items.map((note) => (
              <li key={note.notification_id}>
                <button
                  type="button"
                  onClick={() => openNote(note)}
                  className={cn("w-full rounded px-2 py-2 text-left text-sm hover:bg-muted", !note.read_at && "bg-secondary/40")}
                >
                  <span className="block font-medium">{t(note.title ?? "")}</span>
                  {note.body && <span className="block text-xs text-muted-foreground">{t(note.body)}</span>}
                  {note.sent_at && <span className="block text-[11px] text-muted-foreground">{t(formatDateTime(note.sent_at))}</span>}
                </button>
              </li>
            ))}
          </ul>
      </PopoverContent>
    </Popover>
  );
}
