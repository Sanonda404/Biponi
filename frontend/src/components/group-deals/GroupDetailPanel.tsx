import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  Check,
  Eye,
  Loader2,
  Lock,
  Phone,
  RefreshCw,
  RotateCcw,
  Save,
  UserPlus,
  X,
} from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { field } from "../market-ui";
import { getApiErrorMessage } from "../../api/api";
import { groupDealsApi } from "../../api/groupDealsApi";
import type {
  GroupBuyDetailOut,
  GroupBuyMemberOut,
  GroupBuyPreviewOut,
  GroupDealMode,
  GroupMemberStatus,
  GroupSellDetailOut,
  GroupSellMemberOut,
  GroupSellPreviewOut,
  GroupStatus,
  PickupMode,
} from "../../types/groupDeals";
import { PickupBadge, QuantityProgressBar } from "./GroupDealCards";

interface GroupDetailPanelProps {
  mode: GroupDealMode;
  groupId: string;
  currentUserId: string | null;
  onUpdated?: () => void;
}

const MEMBER_STATUS_BADGE: Record<GroupMemberStatus, string> = {
  invited:
    "bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30",
  requested:
    "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30",
  joined:
    "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  declined: "bg-destructive/15 text-destructive border-destructive/30",
  withdrawn: "bg-muted text-muted-foreground border-border",
};

export function GroupDetailPanel({
  mode,
  groupId,
  currentUserId,
  onUpdated,
}: GroupDetailPanelProps) {
  const { t, language } = useLanguage();
  const locale = language === "bn" ? "bn-BD" : "en-BD";
  const isSell = mode === "sell";

  const [detail, setDetail] = useState<
    GroupSellDetailOut | GroupBuyDetailOut | null
  >(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Group settings form (Creator)
  const [groupStatus, setGroupStatus] = useState<GroupStatus>("open");
  const [maxQtyInput, setMaxQtyInput] = useState("");
  const [pickupMode, setPickupMode] = useState<PickupMode>("hub_pickup");
  const [pickupLocation, setPickupLocation] = useState("");
  const [savingGroup, setSavingGroup] = useState(false);

  // Join / Rejoin request form
  const [reqQty, setReqQty] = useState("");
  const [reqPriceLimit, setReqPriceLimit] = useState("");
  const [reqPickupNote, setReqPickupNote] = useState("");
  const [submittingRequest, setSubmittingRequest] = useState(false);
  const [rejoinMode, setRejoinMode] = useState(false);

  // Invite form via phone number (Creator)
  const [invitePhone, setInvitePhone] = useState("");
  const [inviteQty, setInviteQty] = useState("");
  const [invitePriceLimit, setInvitePriceLimit] = useState("");
  const [inviteNote, setInviteNote] = useState("");
  const [submittingInvite, setSubmittingInvite] = useState(false);

  // Preview state
  const [previewTargetId, setPreviewTargetId] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [sellPreview, setSellPreview] = useState<GroupSellPreviewOut | null>(
    null,
  );
  const [buyPreview, setBuyPreview] = useState<GroupBuyPreviewOut | null>(null);

  // Member status mutation state
  const [actingMemberId, setActingMemberId] = useState<string | null>(null);

  const fetchDetail = useCallback(
    async (isRefetch = false, signal?: AbortSignal) => {
      if (isRefetch) {
        setRefreshing(true);
      } else {
        setLoading((prev) => (detail === null ? true : prev));
      }
      setError("");

      try {
        const data = isSell
          ? await groupDealsApi.getGroupSell(groupId, signal)
          : await groupDealsApi.getGroupBuy(groupId, signal);

        if (signal?.aborted) return;
        setDetail(data);
        setGroupStatus((data.status as GroupStatus) ?? "open");
        setMaxQtyInput(String(data.max_qty ?? ""));
        setPickupMode((data.pickup_mode as PickupMode) ?? "hub_pickup");
        setPickupLocation(data.pickup_location ?? "");
      } catch (err) {
        if (!signal?.aborted) {
          setError(getApiErrorMessage(err, "Failed to load group deal details."));
        }
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [groupId, isSell],
  );

  useEffect(() => {
    const controller = new AbortController();
    void fetchDetail(false, controller.signal);
    return () => controller.abort();
  }, [fetchDetail]);

  const isCreator = Boolean(
    currentUserId && detail && detail.creator_id === currentUserId,
  );

  const myMemberRow = useMemo(() => {
    if (!detail || !currentUserId) return null;
    if (isSell) {
      return (
        (detail as GroupSellDetailOut).members.find(
          (m) => m.farmer_id === currentUserId,
        ) ?? null
      );
    }
    return (
      (detail as GroupBuyDetailOut).members.find(
        (m) => m.buyer_id === currentUserId,
      ) ?? null
    );
  }, [detail, currentUserId, isSell]);

  async function runPreview(candidatePrice: string | number, targetId: string) {
    setPreviewLoading(true);
    setPreviewTargetId(targetId);
    setSellPreview(null);
    setBuyPreview(null);
    setError("");

    try {
      if (isSell) {
        const res = await groupDealsApi.previewGroupSellJoin(
          groupId,
          candidatePrice,
        );
        setSellPreview(res);
      } else {
        const res = await groupDealsApi.previewGroupBuyJoin(
          groupId,
          candidatePrice,
        );
        setBuyPreview(res);
      }
    } catch (err) {
      setError(getApiErrorMessage(err, "Failed to run join preview."));
    } finally {
      setPreviewLoading(false);
    }
  }

  async function handleSaveGroupSettings(e: FormEvent) {
    e.preventDefault();
    if (!detail || savingGroup) return;
    setSavingGroup(true);
    setError("");
    setNotice("");

    try {
      const parsedMax = maxQtyInput.trim() === "" ? null : maxQtyInput.trim();
      if (isSell) {
        await groupDealsApi.updateGroupSell(groupId, {
          status: groupStatus,
          max_qty: parsedMax,
          pickup_mode: pickupMode,
          pickup_location: pickupLocation.trim() || null,
        });
      } else {
        await groupDealsApi.updateGroupBuy(groupId, {
          status: groupStatus,
          max_qty: parsedMax,
          pickup_mode: pickupMode,
          pickup_location: pickupLocation.trim() || null,
        });
      }
      await fetchDetail(true);
      onUpdated?.();
      setNotice(t("Group settings updated."));
    } catch (err) {
      setError(getApiErrorMessage(err, "Failed to update group settings."));
    } finally {
      setSavingGroup(false);
    }
  }

  async function handleRequestJoin(e: FormEvent) {
    e.preventDefault();
    if (submittingRequest) return;
    setSubmittingRequest(true);
    setError("");
    setNotice("");

    try {
      if (isSell) {
        await groupDealsApi.requestJoinGroupSell(groupId, {
          committed_qty_kg: reqQty.trim(),
          offered_min_price: reqPriceLimit.trim(),
          pickup_note: reqPickupNote.trim() || null,
        });
      } else {
        await groupDealsApi.requestJoinGroupBuy(groupId, {
          qty_kg: reqQty.trim(),
          offered_max_price: reqPriceLimit.trim(),
          pickup_note: reqPickupNote.trim() || null,
        });
      }
      setRejoinMode(false);
      await fetchDetail(true);
      onUpdated?.();
      setNotice(t("Join request submitted."));
    } catch (err) {
      setError(getApiErrorMessage(err, "Failed to submit join request."));
    } finally {
      setSubmittingRequest(false);
    }
  }

  async function handleInviteMember(e: FormEvent) {
    e.preventDefault();
    if (submittingInvite) return;
    const cleanPhone = invitePhone.trim();
    if (!cleanPhone) {
      setError(t("Enter a phone number to invite."));
      return;
    }

    setSubmittingInvite(true);
    setError("");
    setNotice("");

    try {
      if (isSell) {
        await groupDealsApi.inviteToGroupSell(groupId, {
          phone_number: cleanPhone,
          committed_qty_kg: inviteQty.trim(),
          offered_min_price: invitePriceLimit.trim(),
          pickup_note: inviteNote.trim() || null,
        });
      } else {
        await groupDealsApi.inviteToGroupBuy(groupId, {
          phone_number: cleanPhone,
          qty_kg: inviteQty.trim(),
          offered_max_price: invitePriceLimit.trim(),
          pickup_note: inviteNote.trim() || null,
        });
      }
      setInvitePhone("");
      setInviteQty("");
      setInvitePriceLimit("");
      setInviteNote("");
      await fetchDetail(true);
      onUpdated?.();
      setNotice(t("Invitation sent."));
    } catch (err) {
      setError(getApiErrorMessage(err, "Failed to invite member."));
    } finally {
      setSubmittingInvite(false);
    }
  }

  async function handleUpdateMemberStatus(
    memberId: string,
    nextStatus: GroupMemberStatus,
    openRejoinAfter = false,
  ) {
    if (actingMemberId) return;
    setActingMemberId(memberId);
    setError("");
    setNotice("");

    try {
      if (isSell) {
        await groupDealsApi.updateGroupSellMemberStatus(groupId, memberId, {
          status: nextStatus,
        });
      } else {
        await groupDealsApi.updateGroupBuyMemberStatus(groupId, memberId, {
          status: nextStatus,
        });
      }
      await fetchDetail(true);
      onUpdated?.();

      if (openRejoinAfter && myMemberRow) {
        if (isSell) {
          const r = myMemberRow as GroupSellMemberOut;
          setReqQty(String(r.committed_qty_kg));
          setReqPriceLimit(String(r.offered_min_price));
          setReqPickupNote(r.pickup_note ?? "");
        } else {
          const r = myMemberRow as GroupBuyMemberOut;
          setReqQty(String(r.qty_kg));
          setReqPriceLimit(String(r.offered_max_price));
          setReqPickupNote(r.pickup_note ?? "");
        }
        setRejoinMode(true);
        setNotice(
          t(
            "Commitment withdrawn. Update your quantity or price limit below and rejoin.",
          ),
        );
      } else {
        setNotice(t("Member status updated."));
      }
    } catch (err) {
      setError(getApiErrorMessage(err, "Failed to update member status."));
    } finally {
      setActingMemberId(null);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-[30vh] items-center justify-center">
        <Loader2 className="size-6 animate-spin text-primary" />
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground">
        {error ? t(error) : t("Group deal not found.")}
      </div>
    );
  }

  const groupPriceLimit = isSell
    ? (detail as GroupSellDetailOut).min_price
    : (detail as GroupBuyDetailOut).max_price;

  return (
    <div className="space-y-6">
      {/* Header Summary */}
      <section className="space-y-4 rounded-xl border bg-card p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
                {t(isSell ? "Group Sell Pool" : "Group Buy Pool")}
              </span>
              <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium capitalize">
                {t(detail.status)}
              </span>
              {isCreator && (
                <span className="rounded-full border border-primary/40 px-2.5 py-0.5 text-xs font-medium text-primary">
                  {t("Pool Creator")}
                </span>
              )}
            </div>
            <h2 className="mt-1.5 text-xl font-bold">
              {t(isSell ? "Group Sell Pool" : "Group Buy Pool")}
            </h2>
          </div>

          <div className="flex items-center gap-3">
            <div className="text-right">
              <span className="block text-[11px] text-muted-foreground">
                {t(
                  isSell
                    ? "Group floor (highest joined min)"
                    : "Group ceiling (lowest joined max)",
                )}
              </span>
              <strong className="text-lg font-bold text-primary">
                ৳{Number(groupPriceLimit).toLocaleString(locale)}/{t("kg")}
              </strong>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={refreshing}
              onClick={() => void fetchDetail(true)}
            >
              <RefreshCw
                className={`size-4 ${refreshing ? "animate-spin" : ""}`}
              />
            </Button>
          </div>
        </div>

        <QuantityProgressBar curQty={detail.cur_qty} maxQty={String(detail.max_qty??"")} />

        <PickupBadge
          pickupMode={detail.pickup_mode}
          pickupLocation={String(detail.pickup_location ?? "")}
        />

        <p className="text-xs text-muted-foreground">
          {t(
            isSell
              ? "The highest joined farmer minimum sets the group floor, which can lift the listing's asking price."
              : "The lowest joined buyer maximum caps the deal price for the group.",
          )}
        </p>
      </section>

      {error && (
        <p
          role="alert"
          className="rounded-md bg-destructive/10 px-4 py-2.5 text-sm font-medium text-destructive"
        >
          {t(error)}
        </p>
      )}

      {notice && !error && (
        <p
          role="status"
          className="rounded-md bg-primary/10 px-4 py-2.5 text-sm font-medium text-primary"
        >
          {notice}
        </p>
      )}

      {/* Pre-approval / Candidate Preview Warning Banner */}
      {sellPreview && (
        <section
          role="status"
          className={`rounded-xl border p-4 text-xs ${
            sellPreview.asking_will_rise
              ? "border-amber-500/50 bg-amber-500/10 text-amber-950 dark:text-amber-200"
              : "border-primary/30 bg-primary/5"
          }`}
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
            <div className="space-y-1">
              <p className="font-semibold">
                {sellPreview.asking_will_rise
                  ? t(
                      "Warning: Approving this member will raise the listing asking price!",
                    )
                  : t("Join preview: Listing asking price will not rise.")}
              </p>
              <p>
                {t("Group floor")}: ৳{sellPreview.current_group_min ?? "—"} → ৳
                {sellPreview.new_group_min ?? "—"} · {t("Listing asking")}: ৳
                {sellPreview.current_asking ?? "—"} → ৳
                {sellPreview.new_asking ?? "—"}
              </p>
            </div>
          </div>
        </section>
      )}

      {buyPreview && (
        <section
          role="status"
          className={`rounded-xl border p-4 text-xs ${
            buyPreview.order_price_conflict
              ? "border-destructive/50 bg-destructive/10 text-destructive"
              : "border-primary/30 bg-primary/5"
          }`}
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <div className="space-y-1">
              <p className="font-semibold">
                {buyPreview.order_price_conflict
                  ? t(
                      "Price conflict: This buyer's maximum price is below the active order/listing threshold!",
                    )
                  : t("Join preview: Compatible with current group ceiling.")}
              </p>
              <p>
                {t("Group ceiling")}: ৳{buyPreview.current_group_max ?? "—"} → ৳
                {buyPreview.new_group_max ?? "—"}
              </p>
            </div>
          </div>
        </section>
      )}

      {/* CREATOR VIEW */}
      {isCreator ? (
        <div className="space-y-6">
          <section className="space-y-3 rounded-xl border bg-card p-5 shadow-xs">
            <h3 className="text-base font-semibold">
              {t("Pool members")} ({detail.members.length})
            </h3>

            {detail.members.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted-foreground">
                {t("No members in this pool yet.")}
              </p>
            ) : (
              <div className="space-y-3">
                {detail.members.map((member) => {
                  const memberId = isSell
                    ? (member as GroupSellMemberOut).farmer_id
                    : (member as GroupBuyMemberOut).buyer_id;
                  const qty = isSell
                    ? (member as GroupSellMemberOut).committed_qty_kg
                    : (member as GroupBuyMemberOut).qty_kg;
                  const privateLimit = isSell
                    ? (member as GroupSellMemberOut).offered_min_price
                    : (member as GroupBuyMemberOut).offered_max_price;
                  const mStatus = (member.status ??
                    "requested") as GroupMemberStatus;
                  const badgeStyle =
                    MEMBER_STATUS_BADGE[mStatus] ??
                    MEMBER_STATUS_BADGE.requested;

                  const displayName =
                    member.full_name?.trim() ||
                    member.phone_number?.trim() ||
                    t("Member");

                  return (
                    <div
                      key={memberId}
                      className="rounded-lg border bg-muted/30 p-3.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-foreground">
                            {displayName}
                          </span>
                          {member.phone_number && (
                            <span className="inline-flex items-center gap-1 text-muted-foreground">
                              <Phone className="size-3" />
                              {member.phone_number}
                            </span>
                          )}
                          <span
                            className={`rounded-full border px-2 py-0.5 font-medium capitalize ${badgeStyle}`}
                          >
                            {t(mStatus)}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-3">
                          <span>
                            {t("Qty")}:{" "}
                            <strong>
                              {Number(qty).toLocaleString(locale)} {t("kg")}
                            </strong>
                          </span>
                          <span>
                            {t(
                              isSell
                                ? "Minimum price per kg accepted"
                                : "Maximum price per kg can pay",
                            )}
                            :{" "}
                            <strong className="text-primary">
                              ৳{Number(privateLimit).toLocaleString(locale)}/
                              {t("kg")}
                            </strong>
                          </span>
                        </div>
                      </div>

                      {member.pickup_note && (
                        <p className="mt-1.5 text-muted-foreground">
                          {t("Pickup note")}: {member.pickup_note}
                        </p>
                      )}

                      {mStatus === "requested" && (
                        <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-2.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={previewLoading}
                            onClick={() =>
                              void runPreview(privateLimit, memberId)
                            }
                          >
                            {previewLoading && previewTargetId === memberId ? (
                              <Loader2 className="size-3.5 animate-spin" />
                            ) : (
                              <Eye className="size-3.5" />
                            )}
                            {t("Run Join Preview")}
                          </Button>

                          <Button
                            type="button"
                            size="sm"
                            disabled={actingMemberId === memberId}
                            onClick={() =>
                              void handleUpdateMemberStatus(memberId, "joined")
                            }
                          >
                            {actingMemberId === memberId ? (
                              <Loader2 className="size-3.5 animate-spin" />
                            ) : (
                              <Check className="size-3.5" />
                            )}
                            {t("Approve")}
                          </Button>

                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={actingMemberId === memberId}
                            onClick={() =>
                              void handleUpdateMemberStatus(memberId, "declined")
                            }
                          >
                            <X className="size-3.5" />
                            {t("Decline")}
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Creator: Invite Member by Phone Number */}
          {detail.status === "open" && (
            <section className="rounded-xl border bg-card p-5 shadow-xs">
              <h3 className="mb-3 flex items-center gap-1.5 text-base font-semibold">
                <UserPlus className="size-4 text-primary" />
                {t(isSell ? "Invite farmer to pool" : "Invite buyer to pool")}
              </h3>

              <form onSubmit={handleInviteMember} className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="block text-xs font-medium">
                    {t(isSell ? "Farmer phone number" : "Buyer phone number")}
                    <input
                      required
                      type="tel"
                      value={invitePhone}
                      onChange={(e) => setInvitePhone(e.target.value)}
                      placeholder="017XXXXXXXX"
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
                      value={inviteQty}
                      onChange={(e) => setInviteQty(e.target.value)}
                      placeholder="100"
                      className={`${field} mt-1`}
                    />
                  </label>

                  <label className="block text-xs font-medium">
                    {t(
                      isSell
                        ? "Minimum price per kg you accept"
                        : "Maximum price per kg you can pay",
                    )}
                    <input
                      required
                      type="number"
                      min="0"
                      step="0.01"
                      value={invitePriceLimit}
                      onChange={(e) => setInvitePriceLimit(e.target.value)}
                      placeholder="40.00"
                      className={`${field} mt-1`}
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-end justify-between gap-3">
                  <label className="block flex-1 text-xs font-medium">
                    {t("Pickup note (optional)")}
                    <input
                      type="text"
                      value={inviteNote}
                      onChange={(e) => setInviteNote(e.target.value)}
                      placeholder={t("e.g. Bringing crates at 7 AM")}
                      className={`${field} mt-1`}
                    />
                  </label>

                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!invitePriceLimit || previewLoading}
                      onClick={() => void runPreview(invitePriceLimit, "invite")}
                    >
                      <Eye className="size-4" />
                      {t("Run Join Preview")}
                    </Button>
                    <Button type="submit" disabled={submittingInvite}>
                      {submittingInvite && <Loader2 className="animate-spin" />}
                      {t("Send Invite")}
                    </Button>
                  </div>
                </div>
              </form>
            </section>
          )}

          {/* Creator: Group Controls */}
          <section className="rounded-xl border bg-card p-5 shadow-xs">
            <h3 className="mb-3 text-base font-semibold">
              {t("Pool settings & pickup controls")}
            </h3>

            <form onSubmit={handleSaveGroupSettings} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-xs font-medium">
                  {t("Pool status")}
                  <select
                    value={groupStatus}
                    onChange={(e) =>
                      setGroupStatus(e.target.value as GroupStatus)
                    }
                    className={`${field} mt-1`}
                  >
                    <option value="open">{t("open")}</option>
                    <option value="closed">{t("closed")}</option>
                    <option value="fulfilled">{t("fulfilled")}</option>
                    <option value="cancelled">{t("cancelled")}</option>
                  </select>
                </label>

                <label className="block text-xs font-medium">
                  {t("Max quantity cap (kg, optional)")}
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={maxQtyInput}
                    onChange={(e) => setMaxQtyInput(e.target.value)}
                    placeholder={t("Leave empty for uncapped")}
                    className={`${field} mt-1`}
                  />
                </label>

                <label className="block text-xs font-medium">
                  {t("Pickup mode")}
                  <select
                    value={pickupMode}
                    onChange={(e) =>
                      setPickupMode(e.target.value as PickupMode)
                    }
                    className={`${field} mt-1`}
                  >
                    <option value="hub_pickup">{t("Hub Pickup")}</option>
                    <option value="shared_transport">
                      {t("Shared Transport")}
                    </option>
                    <option value="seller_pickup">{t("Seller Pickup")}</option>
                  </select>
                </label>

                <label className="block text-xs font-medium">
                  {t("Pickup location / hub")}
                  <input
                    type="text"
                    value={pickupLocation}
                    onChange={(e) => setPickupLocation(e.target.value)}
                    placeholder={t("e.g. Bogura Sadar Collection Hub")}
                    className={`${field} mt-1`}
                  />
                </label>
              </div>

              <Button type="submit" disabled={savingGroup}>
                {savingGroup ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <Save className="size-4" />
                )}
                {t("Save pool settings")}
              </Button>
            </form>
          </section>
        </div>
      ) : (
        /* NON-CREATOR MEMBER / VISITOR VIEW */
        <div className="space-y-6">
          {myMemberRow && (
            <section className="space-y-3 rounded-xl border bg-card p-5 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-semibold">
                  {t("Your commitment")}
                </h3>
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize ${
                    MEMBER_STATUS_BADGE[
                      (myMemberRow.status as GroupMemberStatus) ?? "requested"
                    ] ?? MEMBER_STATUS_BADGE.requested
                  }`}
                >
                  {t(myMemberRow.status)}
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border bg-muted/30 p-3">
                  <span className="block text-[11px] text-muted-foreground">
                    {t("Your committed quantity")}
                  </span>
                  <strong className="text-base">
                    {Number(
                      isSell
                        ? (myMemberRow as GroupSellMemberOut).committed_qty_kg
                        : (myMemberRow as GroupBuyMemberOut).qty_kg,
                    ).toLocaleString(locale)}{" "}
                    {t("kg")}
                  </strong>
                </div>

                <div className="rounded-lg border bg-muted/30 p-3">
                  <span className="block text-[11px] text-muted-foreground">
                    {t(
                      isSell
                        ? "Minimum price per kg you accept"
                        : "Maximum price per kg you can pay",
                    )}
                  </span>
                  <strong className="text-base text-primary">
                    ৳
                    {Number(
                      isSell
                        ? (myMemberRow as GroupSellMemberOut).offered_min_price
                        : (myMemberRow as GroupBuyMemberOut).offered_max_price,
                    ).toLocaleString(locale)}
                    /{t("kg")}
                  </strong>
                </div>
              </div>

              {myMemberRow.pickup_note && (
                <p className="text-xs text-muted-foreground">
                  {t("Pickup note")}: {myMemberRow.pickup_note}
                </p>
              )}

              {myMemberRow.status === "invited" && currentUserId && (
                <div className="rounded-lg border border-blue-500/40 bg-blue-500/10 p-4">
                  <p className="text-sm font-semibold text-blue-900 dark:text-blue-200">
                    {t("You have been invited to join this pool!")}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t(
                      "Review your quantity, private price limit, and pickup hub above before accepting.",
                    )}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={actingMemberId === currentUserId}
                      onClick={() =>
                        void handleUpdateMemberStatus(currentUserId, "joined")
                      }
                    >
                      <Check className="size-4" />
                      {t("Accept invitation")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={actingMemberId === currentUserId}
                      onClick={() =>
                        void handleUpdateMemberStatus(currentUserId, "declined")
                      }
                    >
                      <X className="size-4" />
                      {t("Decline invitation")}
                    </Button>
                  </div>
                </div>
              )}

              {myMemberRow.status === "joined" && currentUserId && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 p-3.5 text-xs">
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Lock className="size-4 shrink-0 text-primary" />
                    <span>
                      {t(
                        "Quantity and price limit are locked while joined. To change terms, withdraw first and rejoin.",
                      )}
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={actingMemberId === currentUserId}
                    onClick={() =>
                      void handleUpdateMemberStatus(
                        currentUserId,
                        "withdrawn",
                        true,
                      )
                    }
                  >
                    <RotateCcw className="size-3.5" />
                    {t("Withdraw & rejoin with new terms")}
                  </Button>
                </div>
              )}
            </section>
          )}

          {detail.status === "open" &&
            (!myMemberRow ||
              rejoinMode ||
              myMemberRow.status === "withdrawn" ||
              myMemberRow.status === "declined") && (
              <section className="rounded-xl border bg-card p-5 shadow-xs">
                <h3 className="mb-3 text-base font-semibold">
                  {t(
                    rejoinMode
                      ? "Rejoin pool with new terms"
                      : "Request to join pool",
                  )}
                </h3>

                <form onSubmit={handleRequestJoin} className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-xs font-medium">
                      {t("Quantity (kg)")}
                      <input
                        required
                        type="number"
                        min="0.01"
                        step="0.01"
                        value={reqQty}
                        onChange={(e) => setReqQty(e.target.value)}
                        placeholder="100"
                        className={`${field} mt-1`}
                      />
                    </label>

                    <label className="block text-xs font-medium">
                      {t(
                        isSell
                          ? "Minimum price per kg you accept"
                          : "Maximum price per kg you can pay",
                      )}
                      <input
                        required
                        type="number"
                        min="0"
                        step="0.01"
                        value={reqPriceLimit}
                        onChange={(e) => setReqPriceLimit(e.target.value)}
                        placeholder="40.00"
                        className={`${field} mt-1`}
                      />
                    </label>
                  </div>

                  <label className="block text-xs font-medium">
                    {t("Pickup note (optional)")}
                    <input
                      type="text"
                      value={reqPickupNote}
                      onChange={(e) => setReqPickupNote(e.target.value)}
                      placeholder={t("e.g. Can deliver to hub by 8 AM")}
                      className={`${field} mt-1`}
                    />
                  </label>

                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!reqPriceLimit || previewLoading}
                      onClick={() => void runPreview(reqPriceLimit, "self")}
                    >
                      <Eye className="size-4" />
                      {t("Run Join Preview")}
                    </Button>
                    <Button type="submit" disabled={submittingRequest}>
                      {submittingRequest && (
                        <Loader2 className="animate-spin" />
                      )}
                      {t("Request to Join Pool")}
                    </Button>
                  </div>
                </form>
              </section>
            )}
        </div>
      )}
    </div>
  );
}