import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { Download, ImageIcon, Loader2, MessageSquare, Play, RotateCcw, Send, Trash2, Video, X } from "lucide-react";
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
import { mediaApi, mediaSrc } from "../../lib/media-api";
import { videoPoster } from "../../lib/media-capture";
import { DEFAULT_RULES, checkPick, fill, formatDuration, formatSize, limitText, newClientId } from "../../lib/media-rules";
import { preparePhoto } from "../../lib/listing-photos";
import { MediaViewer, VoicePlayer } from "../media/MediaViewer";
import { VoiceRecorder, type VoiceClip } from "../media/VoiceRecorder";
import { ActionError } from "./TradeBits";

const PAGE = 50;
const POLL_MS = 15_000;
const RULES = DEFAULT_RULES; // the server checks every file again

/** One entry of the conversation: a text, photo, video or voice bubble, or a centred event line. */
export function MessageItem({
  message,
  myRole,
  onDelete,
}: {
  message: Message;
  myRole: TradeRole;
  onDelete?: (message: Message) => void;
}) {
  const { t } = useLanguage();
  const [viewing, setViewing] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);
  const time = t(formatDateTime(message.sent_at));
  if (message.message_type === "offer_event" || message.message_type === "system") {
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
  const media = message.media ?? null;
  const footer = cn("mt-1 flex items-center gap-1.5 text-[11px]", mine ? "text-primary-foreground/80" : "text-muted-foreground");
  const kindLabel =
    message.message_type === "image" ? t("Photo") : message.message_type === "video" ? t("Video") : message.message_type === "voice" ? t("Voice message") : null;

  return (
    <li className={cn("flex", mine ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[85%] rounded-lg px-3 py-2 text-sm",
          mine ? "bg-primary text-primary-foreground" : "border bg-card",
          message.deleted && "opacity-70",
        )}
      >
        {message.deleted ? (
          <p className="italic">{t("This message was deleted.")}</p>
        ) : (
          <>
            {media && message.message_type === "image" && (
              <button
                type="button"
                className="block overflow-hidden rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => setViewing(0)}
                aria-label={t("Open photo")}
              >
                <img src={mediaSrc(media.url)} alt={t("Photo")} loading="lazy" className="max-h-64 w-auto max-w-full rounded-md object-cover" />
              </button>
            )}
            {media && message.message_type === "video" && (
              <button
                type="button"
                className="relative block overflow-hidden rounded-md bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => setViewing(0)}
                aria-label={t("Play video")}
              >
                {media.poster_url ? (
                  <img src={mediaSrc(media.poster_url)} alt="" loading="lazy" className="max-h-64 w-auto max-w-full object-cover" />
                ) : (
                  <span className="flex h-40 w-56 items-center justify-center text-white/70">
                    <Video className="size-10" aria-hidden />
                  </span>
                )}
                <span className="absolute inset-0 flex items-center justify-center">
                  <span className="flex items-center gap-1 rounded-full bg-black/60 px-2.5 py-1 text-xs font-medium text-white">
                    <Play className="size-3.5 fill-current" aria-hidden />
                    {media.duration_seconds ? formatDuration(media.duration_seconds) : t("Video")}
                  </span>
                </span>
              </button>
            )}
            {media && message.message_type === "voice" && (
              <VoicePlayer src={mediaSrc(media.url) ?? ""} duration={media.duration_seconds} tone={mine ? "primary" : "muted"} />
            )}
            {message.body && <p className={cn("whitespace-pre-wrap break-words", media && "mt-1.5")}>{message.body}</p>}
          </>
        )}
        <p className={footer}>
          <span>
            {mine ? t("You") : t("Them")} · {kindLabel ? `${kindLabel} · ` : ""}
            {time}
          </span>
          {media && !message.deleted && (
            <a href={mediaSrc(media.download_url)} download className="ml-1 inline-flex items-center underline-offset-2 hover:underline"
              aria-label={t("Download")}>
              <Download className="size-3" aria-hidden />
            </a>
          )}
          {mine && onDelete && message.can_delete && !message.deleted && (
            confirming ? (
              <span className="ml-1 inline-flex items-center gap-1">
                <button type="button" className="font-semibold underline" onClick={() => onDelete(message)}>
                  {t("Delete")}
                </button>
                <button type="button" onClick={() => setConfirming(false)} aria-label={t("Keep")}>
                  <X className="size-3" />
                </button>
              </span>
            ) : (
              <button type="button" className="ml-1" onClick={() => setConfirming(true)} aria-label={t("Delete message")}>
                <Trash2 className="size-3" />
              </button>
            )
          )}
        </p>
      </div>
      {media && (message.message_type === "image" || message.message_type === "video") && (
        <MediaViewer items={[media]} index={viewing} onIndex={setViewing} onClose={() => setViewing(null)} />
      )}
    </li>
  );
}

interface Outgoing {
  clientId: string;
  kind: "image" | "video" | "audio";
  file: Blob;
  fileName: string;
  preview: string | null;
  duration: number | null;
  size: number;
  status: "ready" | "sending" | "failed";
  progress: number;
  error: string | null;
}

/** Conversation history with text, photo, video and voice messages (polls every 15 s). */
export function ChatPanel({
  threadId,
  canMessage,
  myRole,
  embedded = false,
}: {
  threadId: string;
  canMessage: boolean;
  myRole: TradeRole;
  /** Inside the floating chat: fills the window, no own border or title (the window has its own header). */
  embedded?: boolean;
}) {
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
  const [outgoing, setOutgoing] = useState<Outgoing[]>([]);
  const [recording, setRecording] = useState(false);
  const [deleted, setDeleted] = useState<Record<string, Message>>({});
  const lastMarked = useRef<string | null>(null);
  const textClientId = useRef<string | null>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);
  const aborts = useRef(new Map<string, AbortController>());
  const outgoingRef = useRef(outgoing);
  useEffect(() => {
    outgoingRef.current = outgoing;
  }, [outgoing]);

  useEffect(
    () => () => {
      aborts.current.forEach((controller) => controller.abort());
      outgoingRef.current.forEach((item) => item.preview && URL.revokeObjectURL(item.preview));
    },
    [],
  );

  const page = latest.state.status === "success" ? latest.state.data : null;
  const messages = useMemo(() => {
    const seen = new Set<string>();
    return [...older.items, ...(page?.items ?? [])]
      .filter((m) => !seen.has(m.message_id) && seen.add(m.message_id))
      .map((m) => deleted[m.message_id] ?? m);
  }, [older.items, page, deleted]);
  const hasMore = older.hasMore ?? page?.has_more ?? false;

  // Keep the newest message in view: on first load, and when one arrives while the reader is
  // already near the bottom (never yank them away from older messages they are reading).
  const listRef = useRef<HTMLDivElement>(null);
  const shownCount = useRef(0);
  useEffect(() => {
    const el = listRef.current;
    const count = messages.length + outgoing.length;
    const before = shownCount.current;
    shownCount.current = count;
    if (!el || count <= before) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 240;
    if (before === 0 || nearBottom) el.scrollTop = el.scrollHeight;
  }, [messages.length, outgoing.length]);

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

  const patch = useCallback((clientId: string, change: Partial<Outgoing>) => {
    setOutgoing((list) => list.map((item) => (item.clientId === clientId ? { ...item, ...change } : item)));
  }, []);

  const dropOutgoing = useCallback((clientId: string) => {
    setOutgoing((list) => {
      list.filter((item) => item.clientId === clientId).forEach((item) => item.preview && URL.revokeObjectURL(item.preview));
      return list.filter((item) => item.clientId !== clientId);
    });
  }, []);

  /** Upload one attachment as its own message. A retry keeps its client id: never sent twice. */
  async function sendOne(item: Outgoing, caption: string | null) {
    const controller = new AbortController();
    aborts.current.set(item.clientId, controller);
    patch(item.clientId, { status: "sending", progress: 0, error: null });
    try {
      let file = item.file;
      let poster: Blob | null = null;
      let duration = item.duration;
      if (item.kind === "image") file = await preparePhoto(item.file as File);
      if (item.kind === "video") {
        const made = await videoPoster(item.file);
        poster = made.poster;
        duration = made.duration;
        if (duration !== null && duration > RULES.video_max_seconds) {
          throw new Error(fill(t("Each video can be at most {limit}."), { limit: t(limitText(RULES.video_max_seconds)) }));
        }
      }
      await mediaApi.sendChat(threadId, item.kind, item.clientId,
        { file, fileName: item.kind === "image" ? "photo.jpg" : item.fileName, poster, duration,
          fields: caption ? { caption } : undefined },
        { signal: controller.signal, onProgress: (p) => patch(item.clientId, { progress: p }) });
      dropOutgoing(item.clientId);
      latest.refresh();
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        dropOutgoing(item.clientId);
        return;
      }
      patch(item.clientId, { status: "failed", error: err instanceof Error ? err.message : "Could not send." });
    } finally {
      aborts.current.delete(item.clientId);
    }
  }

  function addFiles(list: FileList | null, expect: "image" | "video") {
    if (!list) return;
    setError(null);
    const queued: Outgoing[] = [];
    let counts = { photos: 0, videos: 0 };
    for (const file of Array.from(list)) {
      const check = checkPick(file, { ...RULES, photos_left: 10, videos_left: 3 }, counts);
      if (check.error || check.kind !== expect) {
        setError(`${file.name}: ${t(check.error ?? (expect === "image" ? "Choose a photo." : "Choose a video."))}`);
        continue;
      }
      counts = { photos: counts.photos + (check.kind === "image" ? 1 : 0), videos: counts.videos + (check.kind === "video" ? 1 : 0) };
      queued.push({
        clientId: newClientId(), kind: check.kind, file, fileName: file.name, preview: URL.createObjectURL(file),
        duration: null, size: file.size, status: "ready", progress: 0, error: null,
      });
    }
    setOutgoing((current) => [...current, ...queued]);
  }

  async function sendVoice(clip: VoiceClip) {
    const item: Outgoing = {
      clientId: newClientId(), kind: "audio", file: clip.blob, fileName: clip.fileName, preview: null,
      duration: clip.duration, size: clip.blob.size, status: "ready", progress: 0, error: null,
    };
    setOutgoing((current) => [...current, item]);
    await sendOne(item, null);
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    if (sending) return;
    const ready = outgoing.filter((item) => item.status === "ready");
    if (ready.length > 0) {
      // Attachments: the text becomes the first one's caption.
      const caption = draft.trim() ? draft.trim().slice(0, TRADE_LIMITS.message) : null;
      setDraft("");
      setSending(true);
      for (const [index, item] of ready.entries()) await sendOne(item, index === 0 ? caption : null);
      setSending(false);
      return;
    }
    const result = validateMessage(draft);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setSending(true);
    setError(null);
    textClientId.current ??= newClientId();
    try {
      await tradeApi.sendMessage(threadId, result.value, textClientId.current);
      textClientId.current = null;
      setDraft("");
      latest.refresh();
    } catch (err) {
      // The same id is reused on the next try, so a message that did arrive is not sent twice.
      setError(err instanceof Error ? err.message : "Could not send the message.");
    } finally {
      setSending(false);
    }
  }

  async function remove(message: Message) {
    try {
      const done = await mediaApi.deleteChat(threadId, message.message_id);
      setDeleted((current) => ({ ...current, [message.message_id]: done }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the message.");
    }
  }

  return (
    <section aria-labelledby={`${id}-title`} className={embedded ? "flex h-full min-h-0 flex-col bg-card" : "rounded-lg border bg-card"}>
      <h2
        id={`${id}-title`}
        className={embedded ? "sr-only" : "flex items-center gap-2 border-b px-4 py-3 text-sm font-semibold"}
      >
        <MessageSquare className="size-4 text-primary" />
        {t("Conversation")}
      </h2>
      <div ref={listRef} className={cn("overflow-y-auto px-4 py-3", embedded ? "min-h-0 flex-1" : "max-h-[28rem]")}>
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
                  <MessageItem key={message.message_id} message={message} myRole={myRole} onDelete={canMessage ? remove : undefined} />
                ))}
              </ol>
            )}
          </>
        )}
      </div>
      {canMessage ? (
        <form onSubmit={send} className="space-y-2 border-t p-3">
          {outgoing.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label={t("Attachments")}>
              {outgoing.map((item) => (
                <li key={item.clientId} className="relative flex items-center gap-2 rounded-md border bg-secondary/40 p-1.5 pr-2 text-xs">
                  {item.kind === "image" && item.preview && <img src={item.preview} alt="" className="size-12 rounded object-cover" />}
                  {item.kind === "video" && item.preview && (
                    <video src={item.preview} muted playsInline preload="metadata" className="size-12 rounded object-cover" />
                  )}
                  {item.kind === "audio" && <span className="px-1 font-medium">{t("Voice message")} · {formatDuration(item.duration)}</span>}
                  <span className="flex flex-col">
                    <span className="text-muted-foreground">{formatSize(item.size)}</span>
                    {item.status === "sending" && (
                      <span className="flex items-center gap-1">
                        <span className="h-1 w-16 overflow-hidden rounded bg-muted">
                          <span className="block h-full bg-primary" style={{ width: `${Math.round(item.progress * 100)}%` }} />
                        </span>
                        {Math.round(item.progress * 100)}%
                      </span>
                    )}
                    {item.status === "failed" && <span className="max-w-48 text-destructive">{t(item.error ?? "Could not send.")}</span>}
                  </span>
                  {item.status === "failed" && (
                    <Button type="button" size="icon" variant="ghost" className="size-6" onClick={() => sendOne(item, null)}
                      aria-label={t("Try again")}>
                      <RotateCcw className="size-3.5" />
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-6"
                    onClick={() => (item.status === "sending" ? aborts.current.get(item.clientId)?.abort() : dropOutgoing(item.clientId))}
                    aria-label={item.status === "sending" ? t("Cancel upload") : t("Remove")}
                  >
                    <X className="size-3.5" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <label htmlFor={`${id}-draft`} className="sr-only">
            {t("Write a message")}
          </label>
          <div className="flex items-end gap-2">
            {!recording && (
              <>
                <Button type="button" size="icon" variant="outline" onClick={() => photoInput.current?.click()}
                  aria-label={t("Send a photo")} title={t("Send a photo")}>
                  <ImageIcon />
                </Button>
                <Button type="button" size="icon" variant="outline" className="hidden sm:inline-flex" onClick={() => videoInput.current?.click()}
                  aria-label={t("Send a video")} title={t("Send a video")}>
                  <Video />
                </Button>
                <textarea
                  id={`${id}-draft`}
                  rows={2}
                  maxLength={TRADE_LIMITS.message}
                  placeholder={outgoing.some((o) => o.status === "ready") ? t("Add a caption (optional)") : t("Write a message")}
                  className={cn(fieldClass, "min-w-0 flex-1 resize-none")}
                  value={draft}
                  onChange={(e) => {
                    setDraft(e.target.value);
                    setError(null);
                  }}
                />
              </>
            )}
            <VoiceRecorder
              maxSeconds={RULES.voice_max_seconds}
              disabled={sending}
              sending={sending}
              onSend={sendVoice}
              onError={setError}
              onActive={setRecording}
            />
            {!recording && (
              <Button type="submit" disabled={sending} aria-label={t("Send")}>
                {sending ? <Loader2 className="animate-spin" /> : <Send />}
              </Button>
            )}
          </div>
          {!recording && (
            <div className="flex sm:hidden">
              <Button type="button" size="sm" variant="ghost" onClick={() => videoInput.current?.click()}>
                <Video />
                {t("Send a video")}
              </Button>
            </div>
          )}
          <input ref={photoInput} type="file" accept="image/*" multiple className="sr-only" tabIndex={-1}
            onChange={(event) => {
              addFiles(event.target.files, "image");
              event.target.value = "";
            }}
          />
          <input ref={videoInput} type="file" accept="video/mp4,video/webm,video/quicktime" className="sr-only" tabIndex={-1}
            onChange={(event) => {
              addFiles(event.target.files, "video");
              event.target.value = "";
            }}
          />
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
