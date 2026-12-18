import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  CheckCircle2,
  Clock,
  Copy,
  Loader2,
  MapPin,
  MessageSquarePlus,
  Phone,
  RefreshCw,
  Send,
} from "lucide-react";
import { useLanguage } from "../components/language-context";
import { Button } from "../components/ui/button";
import { Skeleton } from "../components/ui/skeleton";
import { getApiErrorMessage } from "../api/api";
import { farmerHelpApi } from "../api/farmerHelpApi";
import { formatLongDate } from "../lib/farmer-listings";
import type { DistrictAgentInfo, FarmerMessageItem } from "../types/districtAgent";
import { cn } from "../lib/utils";

function statusMeta(status: string, t: (key: string) => string) {
  switch (status) {
    case "resolved":
      return {
        label: t("Replied"),
        badgeClass:
          "border-emerald-600/35 bg-emerald-500/15 text-emerald-900 dark:text-emerald-200",
        icon: CheckCircle2,
      };
    case "in_progress":
      return {
        label: t("Being checked"),
        badgeClass:
          "border-amber-500/40 bg-amber-500/15 text-amber-900 dark:text-amber-200",
        icon: Clock,
      };
    case "open":
    default:
      return {
        label: t("Waiting for reply"),
        badgeClass: "border-primary/35 bg-primary/10 text-primary",
        icon: Clock,
      };
  }
}

export function FarmerHelpPage() {
  const { t, language } = useLanguage();
  const isBn = language === "bn";

  const [agent, setAgent] = useState<DistrictAgentInfo | null>(null);
  const [messages, setMessages] = useState<FarmerMessageItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState("");

  const [subject, setSubject] = useState("");
  const [messageText, setMessageText] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [sendSuccess, setSendSuccess] = useState("");
  const [copiedPhone, setCopiedPhone] = useState(false);

  const refreshHelpData = useCallback(async () => {
    setRefreshing(true);
    setLoadError("");

    try {
      const [agentData, msgList] = await Promise.all([
        farmerHelpApi.getMyDistrictAgent(),
        farmerHelpApi.getMyMessages(),
      ]);
      setAgent(agentData);
      setMessages(msgList);
    } catch (err) {
      setLoadError(
        getApiErrorMessage(
          err,
          t("Could not load help details. Please try again."),
        ),
      );
    } finally {
      setRefreshing(false);
    }
  }, [t]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");

    Promise.all([
      farmerHelpApi.getMyDistrictAgent(controller.signal),
      farmerHelpApi.getMyMessages(controller.signal),
    ])
      .then(([agentData, msgList]) => {
        if (controller.signal.aborted) return;
        setAgent(agentData);
        setMessages(msgList);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setLoadError(
          getApiErrorMessage(
            err,
            "Could not load help details. Please try again.",
          ),
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, []);

  async function handleCopyPhone() {
    if (!agent?.phone_number) return;
    try {
      await navigator.clipboard?.writeText(agent.phone_number);
      setCopiedPhone(true);
      window.setTimeout(() => setCopiedPhone(false), 2500);
    } catch {
      /* ignore clipboard error on older browsers */
    }
  }

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    if (sending) return;

    const trimmed = messageText.trim();
    if (!trimmed) {
      setSendError(t("Please write what help you need before sending."));
      return;
    }

    setSending(true);
    setSendError("");
    setSendSuccess("");

    try {
      const created = await farmerHelpApi.sendMessage({
        subject,
        message_text: trimmed,
      });
      setMessages((prev) => [created, ...prev]);
      setSubject("");
      setMessageText("");
      setSendSuccess(
        t("Your message was sent to your district agent. Replies will appear below."),
      );
    } catch (err) {
      setSendError(
        getApiErrorMessage(
          err,
          t("Could not send your message. Please try again."),
        ),
      );
    } finally {
      setSending(false);
    }
  }

  const districtName = agent
    ? isBn
      ? agent.district_name_bn || agent.district.bn || agent.district_name_en
      : agent.district_name_en || agent.district.en || agent.district_name_bn
    : "";

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6 lg:py-8">
      {/* Page heading */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="flex items-center gap-2.5 font-display text-2xl font-bold text-foreground sm:text-3xl">
            {t("Help & District Agent")}
          </h1>
          <p className="text-sm text-muted-foreground sm:text-base">
            {t(
              "Call or send a message to your local district agent for help with product posts, verification, or orders.",
            )}
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="lg"
          disabled={refreshing}
          onClick={() => void refreshHelpData()}
          className="min-h-11 gap-2 rounded-xl font-semibold"
        >
          <RefreshCw className={cn("size-4", refreshing && "animate-spin")} aria-hidden />
          {refreshing ? t("Updating...") : t("Refresh")}
        </Button>
      </div>

      {loadError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 p-4 text-sm font-semibold text-destructive"
        >
          <span>{loadError}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void refreshHelpData()}
          >
            {t("Try again")}
          </Button>
        </div>
      )}

      {loading ? (
        <div role="status" aria-label={t("Loading…")} className="space-y-4">
          <Skeleton className="h-40 w-full rounded-2xl" />
          <Skeleton className="h-56 w-full rounded-2xl" />
          <Skeleton className="h-44 w-full rounded-2xl" />
        </div>
      ) : (
        <>
          {/* 1. District Agent Contact Card */}
          <section
            aria-label={t("Your district agent")}
            className="rounded-2xl border bg-card p-5 shadow-xs sm:p-6"
          >
            <h2 className="text-lg font-bold text-foreground">
              {t("1. Your district agent")}
            </h2>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {t(
                "This person supports farmers in your district and checks product posts.",
              )}
            </p>

            {agent ? (
              <div className="mt-4 flex flex-col gap-4 rounded-xl border bg-muted/25 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1.5">
                  <p className="text-xl font-bold text-foreground">{agent.name}</p>

                  {districtName && (
                    <p className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
                      <MapPin className="size-4 shrink-0 text-primary" aria-hidden />
                      <span>
                        {t("District")}:{" "}
                        <strong className="text-foreground">{districtName}</strong>
                      </span>
                    </p>
                  )}

                  <p className="flex items-center gap-1.5 text-base font-bold text-primary">
                    <Phone className="size-4 shrink-0" aria-hidden />
                    <span>{agent.phone_number}</span>
                  </p>
                </div>

                <div className="flex flex-wrap gap-2.5">
                  <a
                    href={`tel:${agent.phone_number}`}
                    className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-primary px-5 text-base font-bold text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Phone className="size-5" aria-hidden />
                    {t("Call agent")}
                  </a>

                  <Button
                    type="button"
                    variant="outline"
                    size="lg"
                    onClick={() => void handleCopyPhone()}
                    className="min-h-12 gap-2 rounded-xl px-4 text-sm font-semibold"
                  >
                    <Copy className="size-4" aria-hidden />
                    {copiedPhone ? t("Number copied") : t("Copy number")}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="mt-4 rounded-xl border border-dashed bg-muted/20 p-4 text-sm text-muted-foreground">
                {t(
                  "No active district agent is assigned to your district right now. You can still send a message below.",
                )}
              </div>
            )}
          </section>

          {/* 2. Send a Message Form */}
          <section
            aria-label={t("Send a message to your agent")}
            className="rounded-2xl border bg-card p-5 shadow-xs sm:p-6"
          >
            <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
              <MessageSquarePlus className="size-5 text-primary" aria-hidden />
              {t("2. Send a message")}
            </h2>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {t(
                "Write your question in simple words. Your agent will read it and reply here.",
              )}
            </p>

            <form onSubmit={(e) => void handleSend(e)} className="mt-4 space-y-4">
              <label className="block space-y-1.5 text-sm font-semibold text-foreground">
                <span>{t("Topic (optional)")}</span>
                <input
                  type="text"
                  maxLength={200}
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder={t("Example: My post approval or account verification")}
                  className="h-12 w-full rounded-xl border border-input bg-background px-3.5 text-base font-normal text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/30"
                />
              </label>

              <label className="block space-y-1.5 text-sm font-semibold text-foreground">
                <span>{t("Your message")}</span>
                <textarea
                  rows={4}
                  maxLength={4000}
                  required
                  value={messageText}
                  onChange={(e) => setMessageText(e.target.value)}
                  placeholder={t("Write what you need help with...")}
                  className="w-full rounded-xl border border-input bg-background p-3.5 text-base font-normal text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/30"
                />
              </label>

              {sendError && (
                <p
                  role="alert"
                  className="rounded-xl bg-destructive/10 p-3 text-sm font-semibold text-destructive"
                >
                  {sendError}
                </p>
              )}

              {sendSuccess && (
                <p
                  role="status"
                  className="rounded-xl bg-emerald-500/15 p-3 text-sm font-semibold text-emerald-900 dark:text-emerald-200"
                >
                  {sendSuccess}
                </p>
              )}

              <Button
                type="submit"
                size="lg"
                disabled={sending}
                className="min-h-12 w-full gap-2 rounded-xl text-base font-bold sm:w-auto sm:px-6"
              >
                {sending ? (
                  <Loader2 className="size-5 animate-spin" aria-hidden />
                ) : (
                  <Send className="size-5" aria-hidden />
                )}
                {sending ? t("Sending...") : t("Send message")}
              </Button>
            </form>
          </section>

          {/* 3. Sent Messages & Agent Replies */}
          <section
            aria-label={t("Your messages and replies")}
            className="space-y-4 rounded-2xl border bg-card p-5 shadow-xs sm:p-6"
          >
            <div>
              <h2 className="text-lg font-bold text-foreground">
                {t("3. Your messages and agent replies")}
              </h2>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {t(
                  "See the messages you sent and check if your agent has replied.",
                )}
              </p>
            </div>

            {messages.length === 0 ? (
              <div className="rounded-xl border border-dashed bg-muted/20 p-6 text-center text-sm text-muted-foreground">
                {t(
                  "You have not sent any messages yet. Use the box above whenever you need help.",
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {messages.map((msg) => {
                  const badge = statusMeta(msg.status, t);
                  const BadgeIcon = badge.icon;
                  const sentDate = formatLongDate(msg.created_at, language);
                  const repliedDate = formatLongDate(msg.replied_at, language);

                  return (
                    <article
                      key={msg.message_id}
                      className="space-y-3 rounded-2xl border bg-background p-4 shadow-2xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={cn(
                            "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold",
                            badge.badgeClass,
                          )}
                        >
                          <BadgeIcon className="size-3.5" aria-hidden />
                          {badge.label}
                        </span>

                        {sentDate && (
                          <span className="text-xs font-medium text-muted-foreground">
                            {t("Sent on")}: {sentDate}
                          </span>
                        )}
                      </div>

                      {msg.subject && (
                        <h3 className="text-base font-bold text-foreground">
                          {msg.subject}
                        </h3>
                      )}

                      <p className="whitespace-pre-line text-base leading-relaxed text-foreground/95">
                        {msg.message_text}
                      </p>

                      {msg.reply ? (
                        <div className="rounded-xl border border-primary/25 bg-primary/5 p-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-sm font-bold text-primary">
                              {msg.agent_name
                                ? `${t("Reply from")} ${msg.agent_name}`
                                : t("Reply from district agent")}
                            </p>
                            {repliedDate && (
                              <span className="text-xs text-muted-foreground">
                                {repliedDate}
                              </span>
                            )}
                          </div>
                          <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-foreground">
                            {msg.reply}
                          </p>
                        </div>
                      ) : (
                        <p className="rounded-xl bg-muted/40 px-3.5 py-2.5 text-xs font-medium text-muted-foreground">
                          {t("No reply yet. Your agent has not answered this message yet.")}
                        </p>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}