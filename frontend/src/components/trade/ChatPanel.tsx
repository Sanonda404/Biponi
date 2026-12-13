import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { Loader2, MessageSquare, Send } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Skeleton } from "../ui/skeleton";
import { cn } from "../../lib/utils";
import { fieldClass } from "../../lib/buyer";
import { useLiveResource } from "../../hooks/use-live-resource";
import { tradeApi } from "../../lib/trade-api";
import { eventText, formatDateTime, validateMessage } from "../../lib/trade-format";
import type { Message, TradeRole } from "../../lib/trade-types";
import { TRADE_LIMITS } from "../../lib/trade-types";
import { ActionError } from "./TradeBits";

const PAGE = 50;
const POLL_MS = 15_000;

/** One entry of the conversation: a text bubble or a centred event line. */
export function MessageItem({ message, myRole }: { message: Message; myRole: TradeRole }) {
  const { t } = useLanguage();
  const time = t(formatDateTime(message.sent_at));
  if (message.message_type !== "text") {
    return (
      <li className="flex flex-col items-center gap-0.5 py-1 text-center text-xs text-muted-foreground">
        <span className="rounded-full bg-muted px-3 py-1 font-medium text-foreground/80">
          {message.event ? t(eventText(message.event, myRole)) : t("Negotiation updated")}
        </span>
        {message.event?.reason && (
          <span>
            {t("Reason")}: {message.event.reason}
          </span>
        )}
        <span>{time}</span>
      </li>
    );
  }
  const mine = message.sender === "me";
  return (
    <li className={cn("flex", mine ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[85%] rounded-lg px-3 py-2 text-sm",
          mine ? "bg-primary text-primary-foreground" : "border bg-card",
        )}
      >
        <p className="whitespace-pre-wrap break-words">{message.body}</p>
        <p className={cn("mt-1 text-[11px]", mine ? "text-primary-foreground/80" : "text-muted-foreground")}>
          {mine ? t("You") : t("Them")} · {time}
        </p>
      </div>
    </li>
  );
}

/** Conversation history with sending, paging back and read receipts (polls every 15 s). */
export function ChatPanel({ threadId, canMessage, myRole }: { threadId: string; canMessage: boolean; myRole: TradeRole }) {
  const { t } = useLanguage();
  const id = useId();
  const latest = useLiveResource(threadId, (signal) => tradeApi.messages(threadId, { limit: PAGE }, signal), {
    pollMs: POLL_MS,
  });
  const [older, setOlder] = useState<{ items: Message[]; hasMore: boolean | null }>({ items: [], hasMore: null });
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastMarked = useRef<string | null>(null);

  const page = latest.state.status === "success" ? latest.state.data : null;
  const messages = useMemo(() => {
    const seen = new Set<string>();
    return [...older.items, ...(page?.items ?? [])].filter((m) => !seen.has(m.message_id) && seen.add(m.message_id));
  }, [older.items, page]);
  const hasMore = older.hasMore ?? page?.has_more ?? false;

  // Mark the other side's messages as read once they are on screen.
  useEffect(() => {
    const unread = page?.items.filter((m) => m.sender !== "me" && m.read_at === null) ?? [];
    const newest = unread.at(-1)?.message_id ?? null;
    if (!newest || lastMarked.current === newest) return;
    lastMarked.current = newest;
    tradeApi.markRead(threadId).catch(() => {
      lastMarked.current = null;
    });
  }, [page, threadId]);

  async function loadOlder() {
    const first = messages[0];
    if (!first || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const result = await tradeApi.messages(threadId, { before: first.message_id, limit: PAGE });
      setOlder((current) => ({ items: [...result.items, ...current.items], hasMore: result.has_more }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load earlier messages.");
    } finally {
      setLoadingOlder(false);
    }
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    if (sending) return;
    const result = validateMessage(draft);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setSending(true);
    setError(null);
    try {
      await tradeApi.sendMessage(threadId, result.value);
      setDraft("");
      latest.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send the message.");
    } finally {
      setSending(false);
    }
  }

  return (
    <section aria-labelledby={`${id}-title`} className="rounded-lg border bg-card">
      <h2 id={`${id}-title`} className="flex items-center gap-2 border-b px-4 py-3 text-sm font-semibold">
        <MessageSquare className="size-4 text-primary" />
        {t("Conversation")}
      </h2>
      <div className="max-h-[28rem] overflow-y-auto px-4 py-3">
        {latest.state.status === "loading" && (
          <div role="status" aria-label={t("Loading messages…")} className="space-y-2">
            <Skeleton className="h-10 w-2/3" />
            <Skeleton className="ml-auto h-10 w-1/2" />
          </div>
        )}
        {latest.state.status === "error" && (
          <div className="space-y-2 text-sm">
            <ActionError message={latest.state.error.message} />
            <Button variant="outline" size="sm" onClick={latest.reload}>
              {t("Try again")}
            </Button>
          </div>
        )}
        {page && (
          <>
            {hasMore && (
              <div className="mb-3 text-center">
                <Button variant="ghost" size="sm" onClick={loadOlder} disabled={loadingOlder}>
                  {loadingOlder && <Loader2 className="animate-spin" />}
                  {t("Load earlier messages")}
                </Button>
              </div>
            )}
            {messages.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">{t("No messages yet.")}</p>
            ) : (
              <ol className="space-y-2" aria-live="polite">
                {messages.map((message) => (
                  <MessageItem key={message.message_id} message={message} myRole={myRole} />
                ))}
              </ol>
            )}
          </>
        )}
      </div>
      {canMessage ? (
        <form onSubmit={send} className="space-y-2 border-t p-3">
          <label htmlFor={`${id}-draft`} className="sr-only">
            {t("Write a message")}
          </label>
          <div className="flex gap-2">
            <textarea
              id={`${id}-draft`}
              rows={2}
              maxLength={TRADE_LIMITS.message}
              placeholder={t("Write a message")}
              className={cn(fieldClass, "resize-none")}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                setError(null);
              }}
            />
            <Button type="submit" disabled={sending} aria-label={t("Send")}>
              {sending ? <Loader2 className="animate-spin" /> : <Send />}
            </Button>
          </div>
          <ActionError message={error} />
        </form>
      ) : (
        <p className="border-t px-4 py-3 text-xs text-muted-foreground">
          {t("This negotiation is closed. You can read the history but not send messages.")}
        </p>
      )}
    </section>
  );
}
