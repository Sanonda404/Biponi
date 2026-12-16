import { useEffect, useState } from "react";
import { Loader2, Send } from "lucide-react";
import { AgentNavbar } from "../../components/agent/AgentNavbar";
import { Button } from "../../components/ui/button";
import { useLanguage } from "../../components/language-context";
import { districtAgentApi } from "../../api/districtAgentApi";
import type { FarmerMessageItem, MessageStatus } from "../../types/districtAgent";

export function AgentMessagesPage() {
  const { t, language } = useLanguage();
  const [messages, setMessages] = useState<FarmerMessageItem[]>([]);
  const [statusFilter, setStatusFilter] = useState<MessageStatus | "all">("all");
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [replyStatus, setReplyStatus] = useState<Record<string, MessageStatus>>({});
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    districtAgentApi
      .listInboxMessages(statusFilter === "all" ? undefined : statusFilter)
      .then((rows) => {
        if (active) setMessages(rows);
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load messages.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [statusFilter]);

  async function handleReply(messageId: string) {
    if (sendingId) return;
    const text = (replies[messageId] ?? "").trim();
    if (!text) return;

    const nextStatus = replyStatus[messageId] ?? "resolved";
    setSendingId(messageId);
    setError("");
    try {
      const updated = await districtAgentApi.replyToMessage(messageId, {
        reply: text,
        status: nextStatus,
      });
      setMessages((prev) =>
        prev.map((m) => (m.message_id === messageId ? updated : m)),
      );
      setReplies((prev) => ({ ...prev, [messageId]: "" }));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not send reply.");
    } finally {
      setSendingId(null);
    }
  }

  return (
    <div className="min-h-dvh bg-background">
      <AgentNavbar />
      <main className="mx-auto max-w-4xl space-y-5 px-4 py-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-display text-2xl font-bold">{t("Help Farmers")}</h1>
          <div className="flex flex-wrap gap-2">
            {(["all", "open", "in_progress", "resolved"] as const).map((st) => (
              <Button
                key={st}
                type="button"
                size="sm"
                variant={statusFilter === st ? "default" : "outline"}
                onClick={() => setStatusFilter(st)}
              >
                {st === "all"
                  ? t("All")
                  : st === "open"
                    ? t("Open")
                    : st === "in_progress"
                      ? t("In Progress")
                      : t("Resolved")}
              </Button>
            ))}
          </div>
        </div>

        {error && (
          <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
            {t(error)}
          </p>
        )}

        {loading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t("Loading…")}
          </div>
        ) : messages.length === 0 ? (
          <p className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
            {t("No farmer messages found.")}
          </p>
        ) : (
          <div className="space-y-4">
            {messages.map((msg) => {
              const upazila =
                language === "bn"
                  ? msg.upazila_name_bn || msg.upazila?.bn || msg.upazila_name_en
                  : msg.upazila_name_en || msg.upazila?.en || msg.upazila_name_bn;

              return (
                <article key={msg.message_id} className="space-y-3 rounded-lg border bg-card p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h2 className="text-base font-bold">
                        {msg.subject || msg.farmer_name}
                      </h2>
                      <p className="text-xs text-muted-foreground">
                        {msg.farmer_name} ({msg.farmer_phone})
                        {upazila ? ` · ${upazila}` : ""}
                      </p>
                    </div>
                    <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium">
                      {t(msg.status)}
                    </span>
                  </div>

                  <p className="text-sm">{msg.message_text}</p>

                  {msg.reply && (
                    <div className="rounded-md bg-muted/60 p-3 text-sm">
                      <p className="text-xs font-semibold text-muted-foreground">
                        {msg.agent_name || t("District Agent")}
                      </p>
                      <p className="mt-1">{msg.reply}</p>
                    </div>
                  )}

                  <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:items-center">
                    <input
                      type="text"
                      value={replies[msg.message_id] ?? ""}
                      onChange={(e) =>
                        setReplies((prev) => ({ ...prev, [msg.message_id]: e.target.value }))
                      }
                      placeholder={t("Write your reply to help the farmer")}
                      className="h-9 flex-1 rounded-md border bg-background px-3 text-sm"
                    />
                    <select
                      value={replyStatus[msg.message_id] ?? "resolved"}
                      onChange={(e) =>
                        setReplyStatus((prev) => ({
                          ...prev,
                          [msg.message_id]: e.target.value as MessageStatus,
                        }))
                      }
                      className="h-9 rounded-md border bg-background px-2 text-sm"
                    >
                      <option value="open">{t("Open")}</option>
                      <option value="in_progress">{t("In Progress")}</option>
                      <option value="resolved">{t("Resolved")}</option>
                    </select>
                    <Button
                      type="button"
                      size="sm"
                      disabled={sendingId === msg.message_id}
                      onClick={() => void handleReply(msg.message_id)}
                    >
                      {sendingId === msg.message_id ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <Send className="size-4" />
                      )}
                      {t("Send Reply")}
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}