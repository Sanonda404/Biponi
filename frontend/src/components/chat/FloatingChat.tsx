// The chat panel, opened from the menu's "Messages" entry (AppShell: the sidebar on computers,
// the top bar and menu sheet on phones and tablets), which shows the unread count. It is a
// right-hand panel from tablet width up and full screen on phones, so it never sits on top of
// the navigation it was opened from. Farmers and buyers get their negotiation conversations
// (the same ChatPanel as the conversation page: text, photos, videos, voice); district agents
// get their farmers' help requests. No new backend and no extra polling: the unread count comes
// from the app shell's existing poll, the list loads only while the window is open, and an open
// conversation refreshes itself the way it does on its own page.
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  ArrowLeft,
  BadgeCheck,
  ExternalLink,
  Loader2,
  Maximize2,
  Minimize2,
  Phone,
  Send,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { ChatPanel } from "../trade/ChatPanel";
import { useLiveResource } from "../../hooks/use-live-resource";
import { tradeApi } from "../../lib/trade-api";
import { districtAgentApi } from "../../api/districtAgentApi";
import { formatWhen } from "../../lib/admin-api";
import {
  initials,
  isConversationOnScreen,
  messagePreview,
  newestUnread,
  unreadLabel,
} from "../../lib/chat-format";
import { cn } from "../../lib/utils";
import type { Thread } from "../../lib/trade-types";
import type { FarmerMessageItem, MessageStatus } from "../../types/districtAgent";

export type FloatingChatMode = "trade" | "help";

/** Closes the chat panel; the conversation list uses it for its phone-only back button. */
const CloseChat = createContext<(() => void) | null>(null);

export function FloatingChat({
  mode,
  unread,
  onSeen,
  open,
  onOpenChange,
}: {
  mode: FloatingChatMode;
  /** Unread messages (trade) or open help requests (help), from the shell's poll; null = unknown. */
  unread: number | null;
  /** Ask the shell to refresh its count (after messages were read or a request answered). */
  onSeen: () => void;
  /** Whether the panel is open (the shell's menu entry and top-bar button open it). */
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const setOpen = onOpenChange;
  const [expanded, setExpanded] = useState(false);
  const [thread, setThread] = useState<Thread | null>(null);
  const [request, setRequest] = useState<FarmerMessageItem | null>(null);
  // The last conversation opened this session, so "back" returns to it in one tap.
  const [previous, setPrevious] = useState<Thread | null>(null);
  const titleId = useId();
  const { pathname } = useLocation();
  const panel = useRef<HTMLElement>(null);
  // Where focus was when the panel opened (the menu entry), to return it on close.
  const opener = useRef<HTMLElement | null>(null);

  const openThread = useCallback((next: Thread) => {
    setThread(next);
    setPrevious(next);
    setOpen(true);
  }, [setOpen]);
  const openRequest = useCallback((next: FarmerMessageItem) => {
    setRequest(next);
    setOpen(true);
  }, [setOpen]);

  const close = useCallback(() => {
    setOpen(false);
    onSeen();
    opener.current?.focus?.();
  }, [onSeen, setOpen]);

  // Opening moves focus into the panel (its title), so keyboard and screen-reader users land there.
  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel.current?.querySelector<HTMLElement>("h2")?.focus();
  }, [open]);

  // Escape closes the window.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  // Leaving a page closes nothing, but a conversation's own page replaces the window.
  useEffect(() => {
    if (thread && pathname === `/negotiations/${thread.thread_id}`) setOpen(false);
  }, [pathname, thread, setOpen]);

  useIncomingToasts({
    mode,
    unread,
    panelThreadId: open ? thread?.thread_id ?? null : null,
    panelRequestOpen: open && request !== null,
    pathname,
    onOpenThread: openThread,
    onOpenRequest: openRequest,
  });

  return (
    <>
      {open && (
        <section
          ref={panel}
          id="chat-panel"
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
          className={cn(
            // Phones: the whole screen (above the tab bar), with a back/close button on top.
            // Tablets and computers: a panel on the right, under the top bar (so the menu, the
            // notifications and the account menu stay usable), wider when expanded.
            "chat-window fixed inset-0 z-50 flex h-dvh flex-col overflow-hidden bg-card pt-safe pb-safe",
            "sm:bottom-0 sm:left-auto sm:right-0 sm:top-14 sm:h-auto sm:border-l sm:pt-0 sm:shadow-2xl lg:top-16",
            expanded ? "sm:w-[min(48rem,100vw)]" : "sm:w-[min(26rem,100vw)]",
          )}
        >
          <CloseChat.Provider value={close}>
          {mode === "trade" ? (
            <TradeWindow
              titleId={titleId}
              thread={thread}
              previous={previous}
              unread={unread}
              onSelect={openThread}
              onBack={() => {
                setThread(null);
                onSeen();
              }}
              chrome={<WindowButtons expanded={expanded} onExpand={() => setExpanded((v) => !v)} onClose={close} />}
            />
          ) : (
            <HelpWindow
              titleId={titleId}
              request={request}
              unread={unread}
              onSelect={openRequest}
              onBack={() => setRequest(null)}
              onAnswered={(updated) => {
                setRequest(updated);
                onSeen();
              }}
              chrome={<WindowButtons expanded={expanded} onExpand={() => setExpanded((v) => !v)} onClose={close} />}
            />
          )}
          </CloseChat.Provider>
        </section>
      )}
    </>
  );
}

function WindowButtons({ expanded, onExpand, onClose }: { expanded: boolean; onExpand: () => void; onClose: () => void }) {
  const { t } = useLanguage();
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="hidden size-9 sm:inline-flex"
        onClick={onExpand}
        aria-label={t(expanded ? "Make smaller" : "Make larger")}
        aria-pressed={expanded}
      >
        {expanded ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
      </Button>
      <Button type="button" variant="ghost" size="icon" className="size-9" onClick={onClose} aria-label={t("Close chat")}>
        <X className="size-4" />
      </Button>
    </div>
  );
}

function WindowHeader({
  titleId,
  title,
  subtitle,
  avatar,
  onBack,
  chrome,
  extra,
}: {
  titleId: string;
  title: ReactNode;
  subtitle?: ReactNode;
  avatar?: string;
  onBack?: () => void;
  chrome: ReactNode;
  extra?: ReactNode;
}) {
  const { t } = useLanguage();
  const exit = useContext(CloseChat);
  return (
    <header className="flex shrink-0 items-center gap-2 border-b bg-secondary/40 px-2 py-2">
      {/* Phones (full screen): the list's back arrow returns to the page. */}
      {!onBack && exit && (
        <Button type="button" variant="ghost" size="icon" className="size-9 shrink-0 sm:hidden" onClick={exit} aria-label={t("Back to the page")}>
          <ArrowLeft className="size-4" />
        </Button>
      )}
      {onBack && (
        <Button type="button" variant="ghost" size="icon" className="size-9 shrink-0" onClick={onBack} aria-label={t("All conversations")}>
          <ArrowLeft className="size-4" />
        </Button>
      )}
      {avatar !== undefined && (
        <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
          {avatar}
        </span>
      )}
      <div className={cn("min-w-0 flex-1", !onBack && avatar === undefined && "pl-2")}>
        <h2 id={titleId} tabIndex={-1} className="truncate text-sm font-semibold outline-none">
          {title}
        </h2>
        {subtitle && <p className="truncate text-xs text-muted-foreground">{subtitle}</p>}
      </div>
      {extra}
      {chrome}
    </header>
  );
}

// ---------------------------------------------------------------------------
// Farmers and buyers: negotiation conversations
// ---------------------------------------------------------------------------
function TradeWindow({
  titleId,
  thread,
  previous,
  unread,
  onSelect,
  onBack,
  chrome,
}: {
  titleId: string;
  thread: Thread | null;
  previous: Thread | null;
  unread: number | null;
  onSelect: (thread: Thread) => void;
  onBack: () => void;
  chrome: ReactNode;
}) {
  const { t, language } = useLanguage();
  const list = useLiveResource(thread ? null : "floating-chat-threads", (signal) =>
    tradeApi.negotiations({ page_size: 20 }, signal),
  );
  // A new message arrived while the list is shown: refresh it (no timer of its own).
  const { refresh } = list;
  useEffect(() => {
    if (!thread && unread !== null) refresh();
  }, [unread, thread, refresh]);

  if (thread) {
    const crop = language === "bn" ? thread.listing.crop.name_bn || thread.listing.crop.name_en : thread.listing.crop.name_en || thread.listing.crop.name_bn;
    return (
      <>
        <WindowHeader
          titleId={titleId}
          title={
            <span className="inline-flex items-center gap-1">
              {thread.counterparty.full_name}
              {thread.counterparty.is_verified && <BadgeCheck className="size-3.5 text-primary" aria-label={t("Verified")} />}
            </span>
          }
          subtitle={`${t(thread.my_role === "buyer" ? "Farmer" : "Buyer")} · ${crop}`}
          avatar={initials(thread.counterparty.full_name)}
          onBack={onBack}
          chrome={chrome}
          extra={
            <Button asChild variant="ghost" size="icon" className="size-9 shrink-0">
              <Link to={`/negotiations/${thread.thread_id}`} aria-label={t("Open the full conversation")} title={t("Open the full conversation")}>
                <ExternalLink className="size-4" />
              </Link>
            </Button>
          }
        />
        <div className="min-h-0 flex-1">
          <ChatPanel
            key={thread.thread_id}
            threadId={thread.thread_id}
            canMessage={thread.permissions.can_message}
            myRole={thread.my_role}
            embedded
          />
        </div>
      </>
    );
  }

  return (
    <>
      <WindowHeader titleId={titleId} title={t("Messages")} subtitle={t("Your offers and chats")} chrome={chrome} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {previous && (
          <button
            type="button"
            onClick={() => onSelect(previous)}
            className="flex w-full items-center gap-2 border-b bg-muted/30 px-4 py-2 text-left text-xs font-medium text-primary hover:bg-muted/60"
          >
            <ArrowLeft className="size-3.5 rotate-180" aria-hidden />
            {t("Back to")} {previous.counterparty.full_name}
          </button>
        )}
        {list.state.status === "loading" ? (
          <ListLoading />
        ) : list.state.status === "error" ? (
          <ListError message={list.state.error.message} onRetry={list.reload} />
        ) : list.state.data.items.length === 0 ? (
          <p className="px-6 py-10 text-center text-sm text-muted-foreground">
            {t("No conversations yet. Offers and chats with buyers and farmers appear here.")}
          </p>
        ) : (
          <ul className="divide-y">
            {list.state.data.items.map((item) => {
              const crop = language === "bn" ? item.listing.crop.name_bn || item.listing.crop.name_en : item.listing.crop.name_en || item.listing.crop.name_bn;
              return (
                <li key={item.thread_id}>
                  <button
                    type="button"
                    onClick={() => onSelect(item)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground">
                      {initials(item.counterparty.full_name)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={cn("block truncate text-sm", item.unread_count > 0 ? "font-bold" : "font-medium")}>
                        {item.counterparty.full_name}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {crop} · {formatWhen(item.last_activity_at, language)}
                      </span>
                    </span>
                    {item.unread_count > 0 && (
                      <span className="inline-flex min-w-6 items-center justify-center rounded-full bg-clay px-1.5 py-0.5 text-xs font-bold text-clay-foreground tabular">
                        {t(unreadLabel(item.unread_count) ?? "")}
                        <span className="sr-only"> {t("unread")}</span>
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <footer className="shrink-0 border-t px-4 py-2 text-center">
        <Link to="/negotiations" className="text-xs font-medium text-primary hover:underline">
          {t("See all offers and chats")}
        </Link>
      </footer>
    </>
  );
}

// ---------------------------------------------------------------------------
// District agents: farmers' help requests
// ---------------------------------------------------------------------------
function HelpWindow({
  titleId,
  request,
  unread,
  onSelect,
  onBack,
  onAnswered,
  chrome,
}: {
  titleId: string;
  request: FarmerMessageItem | null;
  unread: number | null;
  onSelect: (item: FarmerMessageItem) => void;
  onBack: () => void;
  onAnswered: (item: FarmerMessageItem) => void;
  chrome: ReactNode;
}) {
  const { t, language } = useLanguage();
  const list = useLiveResource(request ? null : "floating-help-inbox", () => districtAgentApi.listInboxMessages());
  const { refresh } = list;
  useEffect(() => {
    if (!request && unread !== null) refresh();
  }, [unread, request, refresh]);

  if (request) {
    return (
      <>
        <WindowHeader
          titleId={titleId}
          title={request.farmer_name}
          subtitle={request.subject || t("Help request")}
          avatar={initials(request.farmer_name)}
          onBack={onBack}
          chrome={chrome}
          extra={
            <Button asChild variant="ghost" size="icon" className="size-9 shrink-0">
              <a href={`tel:${request.farmer_phone}`} aria-label={`${t("Call farmer")} ${request.farmer_phone}`}>
                <Phone className="size-4" />
              </a>
            </Button>
          }
        />
        <HelpThread key={request.message_id} request={request} onAnswered={onAnswered} />
      </>
    );
  }

  const rows = list.state.status === "success" ? [...list.state.data].sort(helpOrder) : [];
  return (
    <>
      <WindowHeader titleId={titleId} title={t("Help requests")} subtitle={t("Questions from farmers in your district")} chrome={chrome} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {list.state.status === "loading" ? (
          <ListLoading />
        ) : list.state.status === "error" ? (
          <ListError message={list.state.error.message} onRetry={list.reload} />
        ) : rows.length === 0 ? (
          <p className="px-6 py-10 text-center text-sm text-muted-foreground">{t("No farmer messages found.")}</p>
        ) : (
          <ul className="divide-y">
            {rows.map((item) => {
              const waiting = item.status !== "resolved";
              return (
                <li key={item.message_id}>
                  <button
                    type="button"
                    onClick={() => onSelect(item)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground">
                      {initials(item.farmer_name)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={cn("block truncate text-sm", waiting ? "font-bold" : "font-medium")}>{item.farmer_name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {item.subject || item.message_text} · {formatWhen(item.created_at, language)}
                      </span>
                    </span>
                    {waiting && <span className="size-2.5 shrink-0 rounded-full bg-clay" aria-label={t(item.status === "open" ? "Open" : "In Progress")} />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <footer className="shrink-0 border-t px-4 py-2 text-center">
        <Link to="/agent/messages" className="text-xs font-medium text-primary hover:underline">
          {t("Open the help page")}
        </Link>
      </footer>
    </>
  );
}

/** Waiting requests first (open, then in progress), newest first within each. */
function helpOrder(a: FarmerMessageItem, b: FarmerMessageItem): number {
  const rank = (s: string) => (s === "open" ? 0 : s === "in_progress" ? 1 : 2);
  return rank(a.status) - rank(b.status) || b.created_at.localeCompare(a.created_at);
}

function HelpThread({ request, onAnswered }: { request: FarmerMessageItem; onAnswered: (item: FarmerMessageItem) => void }) {
  const { t, language } = useLanguage();
  const [reply, setReply] = useState("");
  const [status, setStatus] = useState<MessageStatus>("resolved");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const replyId = useId();

  async function send(event: FormEvent) {
    event.preventDefault();
    const text = reply.trim();
    if (!text || sending) return;
    setSending(true);
    setError(null);
    try {
      const updated = await districtAgentApi.replyToMessage(request.message_id, { reply: text, status });
      setReply("");
      onAnswered(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send reply.");
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3 text-sm">
        <div className="max-w-[85%] rounded-2xl rounded-tl-sm bg-muted px-3 py-2">
          <p className="whitespace-pre-line">{request.message_text}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">{formatWhen(request.created_at, language)}</p>
        </div>
        {request.reply && (
          <div className="ml-auto max-w-[85%] rounded-2xl rounded-tr-sm bg-primary px-3 py-2 text-primary-foreground">
            <p className="whitespace-pre-line">{request.reply}</p>
            {request.replied_at && <p className="mt-1 text-[11px] opacity-80">{formatWhen(request.replied_at, language)}</p>}
          </div>
        )}
        <p className="text-center text-xs text-muted-foreground">
          {t("Status")}: {t(request.status === "open" ? "Open" : request.status === "in_progress" ? "In Progress" : "Resolved")}
        </p>
      </div>
      <form onSubmit={(e) => void send(e)} className="shrink-0 space-y-2 border-t p-3">
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {t(error)}
          </p>
        )}
        <label htmlFor={replyId} className="sr-only">
          {t("Write your reply to help the farmer")}
        </label>
        <textarea
          id={replyId}
          value={reply}
          onChange={(e) => setReply(e.target.value)}
          maxLength={4000}
          rows={2}
          placeholder={t("Write your reply to help the farmer")}
          className="w-full resize-none rounded-lg border bg-background px-3 py-2 text-sm"
        />
        <div className="flex items-center gap-2">
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as MessageStatus)}
            aria-label={t("Status")}
            className="h-9 flex-1 rounded-md border bg-background px-2 text-sm"
          >
            <option value="in_progress">{t("In Progress")}</option>
            <option value="resolved">{t("Resolved")}</option>
          </select>
          <Button type="submit" size="sm" disabled={sending || !reply.trim()}>
            {sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
            {t("Send Reply")}
          </Button>
        </div>
      </form>
    </>
  );
}

function ListLoading() {
  const { t } = useLanguage();
  return (
    <div role="status" className="flex items-center justify-center gap-2 px-4 py-10 text-sm text-muted-foreground">
      <Loader2 className="size-4 animate-spin" aria-hidden />
      {t("Loading…")}
    </div>
  );
}

function ListError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useLanguage();
  return (
    <div role="alert" className="space-y-3 px-4 py-8 text-center text-sm">
      <p>{t(message)}</p>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        {t("Try again")}
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Incoming messages: one toast per new message, never for what is already on screen
// ---------------------------------------------------------------------------
function useIncomingToasts({
  mode,
  unread,
  panelThreadId,
  panelRequestOpen,
  pathname,
  onOpenThread,
  onOpenRequest,
}: {
  mode: FloatingChatMode;
  unread: number | null;
  panelThreadId: string | null;
  panelRequestOpen: boolean;
  pathname: string;
  onOpenThread: (thread: Thread) => void;
  onOpenRequest: (item: FarmerMessageItem) => void;
}) {
  const { t } = useLanguage();
  const previous = useRef<number | null>(null);
  // The latest values, read when the (slower) lookups finish.
  const live = useRef({ panelThreadId, panelRequestOpen, pathname, onOpenThread, onOpenRequest, t });
  useEffect(() => {
    live.current = { panelThreadId, panelRequestOpen, pathname, onOpenThread, onOpenRequest, t };
  });

  useEffect(() => {
    if (unread === null) return;
    const before = previous.current;
    previous.current = unread;
    // The first count after sign-in is not news; only a rise is.
    if (before === null || unread <= before) return;
    const controller = new AbortController();
    const { signal } = controller;

    if (mode === "trade") {
      (async () => {
        const page = await tradeApi.negotiations({ page_size: 20 }, signal);
        const thread = newestUnread(page.items);
        if (!thread) return;
        const now = live.current;
        if (isConversationOnScreen(thread.thread_id, { panelThreadId: now.panelThreadId, pathname: now.pathname })) return;
        const messages = await tradeApi.messages(thread.thread_id, { limit: 1 }, signal);
        const last = messages.items.at(-1);
        const tr = live.current.t;
        toast(thread.counterparty.full_name, {
          id: `chat-${thread.thread_id}`,
          description: last ? tr(messagePreview(last, thread.my_role)) : tr("New message"),
          action: { label: tr("Open"), onClick: () => live.current.onOpenThread(thread) },
        });
      })().catch(() => undefined);
    } else {
      (async () => {
        if (live.current.panelRequestOpen || live.current.pathname === "/agent/messages") return;
        const inbox = await districtAgentApi.listInboxMessages("open");
        const newest = [...inbox].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
        if (!newest) return;
        const tr = live.current.t;
        toast(`${tr("New help request")}: ${newest.farmer_name}`, {
          id: `help-${newest.message_id}`,
          description: newest.subject || newest.message_text.slice(0, 80),
          action: { label: tr("Open"), onClick: () => live.current.onOpenRequest(newest) },
        });
      })().catch(() => undefined);
    }
    return () => controller.abort();
  }, [unread, mode]);
}
