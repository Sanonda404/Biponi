import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  Loader2,
  MessageSquare,
  Mic,
  RefreshCw,
  Send,
  ShieldCheck,
  Truck,
  X,
} from "lucide-react";
import { Button } from "../components/ui/button";
import { useLanguage } from "../components/language-context";
import { BuyerShell } from "../components/buyer/BuyerShell";
import { useAuth } from "../hooks/use-auth";
import { getApiErrorMessage } from "../api/api";
import { fieldClass as field } from "../lib/buyer";
import { negotiationApi } from "../api/negotiationApi";
import type {
  ConfirmedOrderSummary,
  NegotiationThreadDetail,
  Offer,
} from "../types/negotiation";

export function NegotiationDetailPage() {
  const { t, language } = useLanguage();
  const locale = language === "bn" ? "bn-BD" : "en-BD";
  const { threadId } = useParams();
  const navigate = useNavigate();
  const { state: authState } = useAuth();

  const currentUserId =
    authState.status === "authenticated" ? authState.user.user_id : null;
  const accountRole =
    authState.status === "authenticated" ? authState.user.role : "buyer";

  const [detail, setDetail] = useState<NegotiationThreadDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [statusNotice, setStatusNotice] = useState("");

  // Offer / Counter-offer form state
  const [pricePerKg, setPricePerKg] = useState("");
  const [quantityKg, setQuantityKg] = useState("");
  const [transportFare, setTransportFare] = useState("");
  const [deliveryDate, setDeliveryDate] = useState("");
  const [deliveryTerms, setDeliveryTerms] = useState("");
  const [submittingOffer, setSubmittingOffer] = useState(false);

  // Accept / Reject state
  const [deliveryAddressInput, setDeliveryAddressInput] = useState("");
  const [actingOfferId, setActingOfferId] = useState<string | null>(null);
  const [confirmedOrder, setConfirmedOrder] =
    useState<ConfirmedOrderSummary | null>(null);
  const [creatingTransport, setCreatingTransport] = useState(false);

  // Message form state
  const [messageBody, setMessageBody] = useState("");
  const [voiceUrl, setVoiceUrl] = useState("");
  const [sendingMessage, setSendingMessage] = useState(false);

  const loadDetail = useCallback(
    async (isManual = false, signal?: AbortSignal) => {
      if (!threadId) return;
      if (isManual) {
        setRefreshing(true);
      } else {
        setLoading((prev) => (detail === null ? true : prev));
      }
      setError("");

      try {
        const res = await negotiationApi.getThreadDetail(threadId, signal);
        if (!signal?.aborted) {
          setDetail(res);
        }
      } catch (err) {
        if (!signal?.aborted) {
          setError(
            getApiErrorMessage(err, "Could not load negotiation details."),
          );
        }
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [threadId],
  );

  useEffect(() => {
    if (!threadId) return;
    const controller = new AbortController();
    void loadDetail(false, controller.signal);
    return () => controller.abort();
  }, [threadId, loadDetail]);


  const myParticipant = useMemo(
    () => detail?.participants.find((p) => p.user_id === currentUserId) ?? null,
    [detail, currentUserId],
  );

  const effectiveViewRole =
    myParticipant?.role_in_thread === "farmer" ||
    myParticipant?.role_in_thread === "buyer"
      ? myParticipant.role_in_thread
      : accountRole;

  const latestOffer: Offer | null = useMemo(() => {
    if (!detail?.offers.length) return null;
    return detail.offers[detail.offers.length - 1] ?? null;
  }, [detail]);

  const pendingOffer: Offer | null = useMemo(() => {
    if (!detail?.offers.length) return null;
    for (let i = detail.offers.length - 1; i >= 0; i -= 1) {
      if (detail.offers[i].status === "pending") return detail.offers[i];
    }
    return null;
  }, [detail]);

  const isThreadOpen = detail?.status === "open";

  async function handleOfferSubmit(e: FormEvent) {
    e.preventDefault();
    if (!threadId || submittingOffer) return;
    setError("");
    setStatusNotice("");

    const cleanPrice = pricePerKg.trim();
    const cleanQty = quantityKg.trim();

    if (!cleanPrice || Number(cleanPrice) < 0) {
      setError(t("Please enter a valid price per kg."));
      return;
    }
    if (!cleanQty || Number(cleanQty) <= 0) {
      setError(t("Please enter a valid quantity in kg greater than 0."));
      return;
    }

    setSubmittingOffer(true);
    try {
      await negotiationApi.proposeOffer(threadId, {
        parent_offer_id: latestOffer?.offer_id ?? null,
        price_per_kg: cleanPrice,
        quantity_kg: cleanQty,
        transport_fare: transportFare.trim() ? transportFare.trim() : null,
        delivery_date: deliveryDate.trim() ? deliveryDate.trim() : null,
        delivery_terms: deliveryTerms.trim() ? deliveryTerms.trim() : null,
      });

      setPricePerKg("");
      setQuantityKg("");
      setTransportFare("");
      setDeliveryDate("");
      setDeliveryTerms("");
      setStatusNotice(t("Offer submitted."));
      await loadDetail(true);
    } catch (err) {
      setError(getApiErrorMessage(err, t("Could not submit offer.")));
    } finally {
      setSubmittingOffer(false);
    }
  }

  async function handleAcceptOffer(offer: Offer) {
    if (actingOfferId) return;
    setError("");
    setStatusNotice("");
    setActingOfferId(offer.offer_id);

    try {
      const accepted = await negotiationApi.acceptOffer(
        offer.offer_id,
        deliveryAddressInput,
      );
      setConfirmedOrder(accepted.order);
      setStatusNotice(
        t("Offer accepted and order confirmed."),
      );
      await loadDetail(true);
    } catch (err) {
      setError(getApiErrorMessage(err, t("Could not accept offer.")));
    } finally {
      setActingOfferId(null);
    }
  }

  async function handleRejectOffer(offer: Offer) {
    if (actingOfferId) return;
    setError("");
    setStatusNotice("");
    setActingOfferId(offer.offer_id);

    try {
      await negotiationApi.rejectOffer(offer.offer_id);
      setStatusNotice(t("Offer rejected."));
      await loadDetail(true);
    } catch (err) {
      setError(getApiErrorMessage(err, t("Could not reject offer.")));
    } finally {
      setActingOfferId(null);
    }
  }

  async function handleSendMessage(e: FormEvent) {
    e.preventDefault();
    if (!threadId || sendingMessage) return;
    const cleanBody = messageBody.trim();
    const cleanVoice = voiceUrl.trim();
    if (!cleanBody && !cleanVoice) return;

    setError("");
    setSendingMessage(true);
    try {
      await negotiationApi.sendMessage(threadId, {
        message_type: cleanVoice ? "voice" : "text",
        body: cleanBody || null,
        voice_url: cleanVoice || null,
        offer_id: latestOffer?.offer_id ?? null,
      });
      setMessageBody("");
      setVoiceUrl("");
      const messages = await negotiationApi.listMessages(threadId);
      setDetail((prev) => (prev ? { ...prev, messages } : prev));
    } catch (err) {
      setError(getApiErrorMessage(err, t("Could not send message.")));
    } finally {
      setSendingMessage(false);
    }
  }

  async function handleStartTransportThread() {
    if (!confirmedOrder?.order_id || creatingTransport) return;
    setError("");
    setCreatingTransport(true);
    try {
      const transportThread = await negotiationApi.createOrGetThread({
        thread_type: "transport",
        order_id: confirmedOrder.order_id,
      });
      navigate(`/negotiations/${transportThread.thread_id}`);
    } catch (err) {
      setError(
        getApiErrorMessage(err, t("Could not start transport thread.")),
      );
    } finally {
      setCreatingTransport(false);
    }
  }

  const backHref =
    effectiveViewRole === "farmer" ? "/farmer-dashboard" : "/";

  return (
    <BuyerShell>
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            to={backHref}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            <ArrowLeft className="size-4" />
            {t(
              effectiveViewRole === "farmer"
                ? "Back to dashboard"
                : "Back to marketplace",
            )}
          </Link>

          {threadId && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={refreshing}
              onClick={() => void loadDetail(true)}
            >
              <RefreshCw
                className={`size-4 ${refreshing ? "animate-spin" : ""}`}
              />
              {t("Refresh")}
            </Button>
          )}
        </div>

        {loading ? (
          <div className="flex min-h-[40vh] items-center justify-center">
            <Loader2 className="size-6 animate-spin text-primary" />
          </div>
        ) : !detail ? (
          <div className="rounded-xl border bg-card p-8 text-center">
            <p className="text-sm text-muted-foreground">
              {error || t("Negotiation thread not found.")}
            </p>
          </div>
        ) : (
          <>
            <header className="flex flex-wrap items-start justify-between gap-4 rounded-xl border bg-card p-5 shadow-xs">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold capitalize text-primary">
                    {t(
                      effectiveViewRole === "farmer"
                        ? "Farmer view"
                        : "Buyer view",
                    )}
                  </span>
                  <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium capitalize">
                    {t(detail.status ?? "open")}
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">
                    #{detail.thread_id.slice(0, 8)}
                  </span>
                </div>

                <h1 className="text-2xl font-bold">
                  {t("Negotiation room")}
                </h1>
                <p className="text-xs text-muted-foreground">
                  {t("Participants")}: {detail.participants.length}
                  {detail.listing_id
                    ? ` · ${t("Listing")} #${detail.listing_id.slice(0, 8)}`
                    : ""}
                </p>
              </div>

              {detail.listing_id && (
                <Button variant="outline" size="sm" asChild>
                  <Link to={`/listings/${detail.listing_id}`}>
                    {t("View listing")}
                  </Link>
                </Button>
              )}
            </header>

            {error && (
              <p
                role="alert"
                className="rounded-md bg-destructive/10 px-4 py-2.5 text-sm font-medium text-destructive"
              >
                {error}
              </p>
            )}

            {statusNotice && !error && (
              <p
                role="status"
                className="rounded-md bg-primary/10 px-4 py-2.5 text-sm font-medium text-primary"
              >
                {statusNotice}
              </p>
            )}

            {confirmedOrder && (
              <section className="rounded-xl border border-primary/40 bg-primary/5 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-sm font-semibold text-primary">
                      <ShieldCheck className="size-4" />
                      <span>{t("Order confirmed")}</span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {t("Order ID")}:{" "}
                      <span className="font-mono text-foreground">
                        {confirmedOrder.order_id}
                      </span>
                      {confirmedOrder.total_amount !== undefined &&
                      confirmedOrder.total_amount !== null
                        ? ` · ${t("Total")}: ৳${Number(confirmedOrder.total_amount).toLocaleString(locale)}`
                        : ""}
                    </p>
                  </div>

                  <Button
                    type="button"
                    size="sm"
                    disabled={creatingTransport}
                    onClick={() => void handleStartTransportThread()}
                  >
                    {creatingTransport ? (
                      <Loader2 className="animate-spin" />
                    ) : (
                      <Truck className="size-4" />
                    )}
                    {t("Start transport chat")}
                  </Button>
                </div>
              </section>
            )}

            <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
              {/* Left column: Offer history + Propose/Counter form */}
              <div className="space-y-6">
                <section className="rounded-xl border bg-card p-5 shadow-xs">
                  <h2 className="mb-4 text-lg font-semibold">
                    {t("Offer history")}
                  </h2>

                  {detail.offers.length === 0 ? (
                    <p className="py-6 text-center text-sm text-muted-foreground">
                      {t("No offers proposed yet.")}
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {detail.offers.map((offer, idx) => {
                        const isMine = offer.proposed_by === currentUserId;
                        const isPending = offer.status === "pending";

                        return (
                          <div
                            key={offer.offer_id}
                            className="rounded-lg border bg-muted/30 p-4"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-semibold">
                                {t("Offer")} #{idx + 1} ·{" "}
                                {isMine ? t("You") : t("Counterparty")}
                              </span>
                              <span className="rounded-full bg-background px-2.5 py-0.5 text-xs font-medium capitalize">
                                {t(offer.status ?? "pending")}
                              </span>
                            </div>

                            <div className="mt-2 grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
                              <div>
                                <span className="block text-[11px] text-muted-foreground">
                                  {t("Rate")}
                                </span>
                                <strong className="text-primary">
                                  {offer.price_per_kg
                                    ? `৳${Number(offer.price_per_kg).toLocaleString(locale)}/${t("kg")}`
                                    : "—"}
                                </strong>
                              </div>

                              <div>
                                <span className="block text-[11px] text-muted-foreground">
                                  {t("Quantity")}
                                </span>
                                <strong>
                                  {offer.quantity_kg
                                    ? `${Number(offer.quantity_kg).toLocaleString(locale)} ${t("kg")}`
                                    : "—"}
                                </strong>
                              </div>

                              <div>
                                <span className="block text-[11px] text-muted-foreground">
                                  {t("Transport fare")}
                                </span>
                                <strong>
                                  {offer.transport_fare
                                    ? `৳${Number(offer.transport_fare).toLocaleString(locale)}`
                                    : "—"}
                                </strong>
                              </div>
                            </div>

                            {(offer.delivery_date || offer.delivery_terms) && (
                              <p className="mt-2 text-xs text-muted-foreground">
                                {offer.delivery_date
                                  ? `${t("Delivery date")}: ${offer.delivery_date}`
                                  : ""}
                                {offer.delivery_date && offer.delivery_terms
                                  ? " · "
                                  : ""}
                                {offer.delivery_terms ?? ""}
                              </p>
                            )}

                            {isPending && isThreadOpen && !isMine && (
                              <div className="mt-3 space-y-2.5 border-t pt-3">
                                <label className="block text-xs font-medium">
                                  {t("Delivery address (optional)")}
                                  <input
                                    type="text"
                                    value={deliveryAddressInput}
                                    onChange={(e) =>
                                      setDeliveryAddressInput(e.target.value)
                                    }
                                    placeholder={t(
                                      "Enter delivery address for order confirmation",
                                    )}
                                    className={`${field} mt-1`}
                                  />
                                </label>

                                <div className="flex flex-wrap gap-2">
                                  <Button
                                    type="button"
                                    size="sm"
                                    disabled={actingOfferId === offer.offer_id}
                                    onClick={() => void handleAcceptOffer(offer)}
                                  >
                                    {actingOfferId === offer.offer_id ? (
                                      <Loader2 className="size-3.5 animate-spin" />
                                    ) : (
                                      <Check className="size-3.5" />
                                    )}
                                    {t("Accept offer")}
                                  </Button>

                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    disabled={actingOfferId === offer.offer_id}
                                    onClick={() => void handleRejectOffer(offer)}
                                  >
                                    <X className="size-3.5" />
                                    {t("Reject offer")}
                                  </Button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {isThreadOpen && (
                  <section className="rounded-xl border bg-card p-5 shadow-xs">
                    <h2 className="mb-3 text-lg font-semibold">
                      {t(
                        detail.offers.length > 0
                          ? "Send counter-offer"
                          : "Send opening offer",
                      )}
                    </h2>
                    {pendingOffer && (
                      <p className="mb-3 text-xs text-muted-foreground">
                        {t("Replying to latest offer")}:{" "}
                        {pendingOffer.price_per_kg
                          ? `৳${pendingOffer.price_per_kg}/${t("kg")}`
                          : ""}
                      </p>
                    )}

                    <form onSubmit={handleOfferSubmit} className="space-y-3">
                      <div className="grid gap-3 sm:grid-cols-3">
                        <label className="block text-xs font-medium">
                          {t("Price per kg (৳)")}
                          <input
                            required
                            type="number"
                            min="0"
                            step="0.01"
                            value={pricePerKg}
                            onChange={(e) => setPricePerKg(e.target.value)}
                            placeholder="38.00"
                            className={`${field} mt-1`}
                          />
                        </label>

                        <label className="block text-xs font-medium">
                          {t("Quantity (kg)")}
                          <input
                            required
                            type="number"
                            min="0.01"
                            step="0.01"
                            value={quantityKg}
                            onChange={(e) => setQuantityKg(e.target.value)}
                            placeholder="80.00"
                            className={`${field} mt-1`}
                          />
                        </label>

                        <label className="block text-xs font-medium">
                          {t("Transport fare (৳)")}
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={transportFare}
                            onChange={(e) => setTransportFare(e.target.value)}
                            placeholder="200.00"
                            className={`${field} mt-1`}
                          />
                        </label>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="block text-xs font-medium">
                          {t("Delivery date")}
                          <input
                            type="date"
                            value={deliveryDate}
                            onChange={(e) => setDeliveryDate(e.target.value)}
                            className={`${field} mt-1`}
                          />
                        </label>

                        <label className="block text-xs font-medium">
                          {t("Delivery terms")}
                          <input
                            type="text"
                            value={deliveryTerms}
                            onChange={(e) => setDeliveryTerms(e.target.value)}
                            placeholder={t("e.g. Pickup at union point")}
                            className={`${field} mt-1`}
                          />
                        </label>
                      </div>

                      <Button
                        type="submit"
                        disabled={submittingOffer}
                        className="w-full sm:w-auto"
                      >
                        {submittingOffer && (
                          <Loader2 className="animate-spin" />
                        )}
                        {t("Submit offer")}
                      </Button>
                    </form>
                  </section>
                )}
              </div>

              {/* Right column: Thread Messages */}
              <section className="flex flex-col justify-between rounded-xl border bg-card p-5 shadow-xs">
                <div>
                  <div className="mb-4 flex items-center gap-2">
                    <MessageSquare className="size-5 text-primary" />
                    <h2 className="text-lg font-semibold">
                      {t("Messages & voice notes")}
                    </h2>
                  </div>

                  {detail.messages.length === 0 ? (
                    <p className="py-8 text-center text-sm text-muted-foreground">
                      {t("No messages yet. Start the conversation below.")}
                    </p>
                  ) : (
                    <div className="max-h-96 space-y-2.5 overflow-y-auto pr-1">
                      {detail.messages.map((msg) => {
                        const mine = msg.sender_id === currentUserId;
                        return (
                          <div
                            key={msg.message_id}
                            className={`rounded-lg border p-3 text-sm ${
                              mine
                                ? "ml-6 bg-primary/10 border-primary/25"
                                : "mr-6 bg-muted/40"
                            }`}
                          >
                            <div className="mb-1 flex items-center justify-between text-[11px] text-muted-foreground">
                              <span>{mine ? t("You") : t("Counterparty")}</span>
                              {msg.sent_at && (
                                <span>
                                  {new Date(msg.sent_at).toLocaleTimeString(
                                    locale,
                                    { hour: "2-digit", minute: "2-digit" },
                                  )}
                                </span>
                              )}
                            </div>

                            {msg.body && <p>{msg.body}</p>}

                            {msg.voice_url && (
                              <div className="mt-1.5 flex items-center gap-1.5 text-xs text-primary">
                                <Mic className="size-3.5" />
                                <a
                                  href={msg.voice_url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="underline"
                                >
                                  {t("Listen to voice note")}
                                </a>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <form
                  onSubmit={handleSendMessage}
                  className="mt-4 space-y-2.5 border-t pt-4"
                >
                  <input
                    type="text"
                    value={messageBody}
                    onChange={(e) => setMessageBody(e.target.value)}
                    placeholder={t("Write a message or note...")}
                    className={field}
                  />
                  <div className="flex gap-2">
                    <input
                      type="url"
                      value={voiceUrl}
                      onChange={(e) => setVoiceUrl(e.target.value)}
                      placeholder={t("Voice note URL (optional)")}
                      className={field}
                    />
                    <Button
                      type="submit"
                      disabled={
                        sendingMessage ||
                        (!messageBody.trim() && !voiceUrl.trim())
                      }
                    >
                      {sendingMessage ? (
                        <Loader2 className="animate-spin" />
                      ) : (
                        <Send className="size-4" />
                      )}
                      {t("Send")}
                    </Button>
                  </div>
                </form>
              </section>
            </div>
          </>
        )}
      </main>
    </BuyerShell>
  );
}