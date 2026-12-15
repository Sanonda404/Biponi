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
  GroupMemberAction,
  GroupMemberStatus,
  GroupSellDetailOut,
  GroupSellMemberOut,
  GroupSellPreviewOut,
  GroupStatus,
  NearMember,
  PickupMode,
} from "../../types/groupDeals";
import { PickupBadge, QuantityProgressBar } from "./GroupDealCards";

interface GroupDetailPanelProps {
  mode: GroupDealMode;
  groupId: string;
  currentUserId: string | null;
  /** Whether the signed-in user has the role that can join (farmers: selling, buyers: buying). */
  canJoin?: boolean;
  onUpdated?: () => void;
}

// The creator moves a group open <-> closed, or ends it (fulfilled, cancelled). The server
// enforces the same steps; ended groups cannot change at all.
const NEXT_GROUP_STATUSES: Record<string, GroupStatus[]> = {
  open: ["open", "closed", "fulfilled", "cancelled"],
  closed: ["closed", "open", "fulfilled", "cancelled"],
};

const MEMBER_STATUS_BADGE: Record<GroupMemberStatus, string> = {
  invited: "bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30",
  requested: "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30",
  joined: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  declined: "bg-destructive/15 text-destructive border-destructive/30",
  withdrawn: "bg-muted text-muted-foreground border-border",
};

export function GroupDetailPanel({
  mode,
  groupId,
  currentUserId,
  canJoin = true,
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

  // Join / Rejoin request form (Non-creator or creator adding commitment)
  const [reqQty, setReqQty] = useState("");
  const [reqPriceLimit, setReqPriceLimit] = useState("");
  const [reqPickupNote, setReqPickupNote] = useState("");
  const [submittingRequest, setSubmittingRequest] = useState(false);
  const [rejoinMode, setRejoinMode] = useState(false);

  // Invite form (Creator)
  const [inviteUserId, setInviteUserId] = useState("");
  const [invitePhone, setInvitePhone] = useState("");
  // Invite someone from "near you" or by a phone number you already have (null: the default).
  const [inviteByChoice, setInviteBy] = useState<"near" | "phone" | null>(null);
  const [inviteQty, setInviteQty] = useState("");
  const [invitePriceLimit, setInvitePriceLimit] = useState("");
  const [inviteNote, setInviteNote] = useState("");
  const [submittingInvite, setSubmittingInvite] = useState(false);

  // People near the creator, to invite (loaded when the invite form shows)
  const [nearby, setNearby] = useState<NearMember[] | null>(null);
  const [nearbyError, setNearbyError] = useState("");
  const inviteBy = inviteByChoice ?? (nearby && nearby.length > 0 ? "near" : "phone");

  // Preview state
  const [previewTargetId, setPreviewTargetId] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [sellPreview, setSellPreview] = useState<GroupSellPreviewOut | null>(null);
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
        setMaxQtyInput(data.max_qty == null ? "" : String(data.max_qty));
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

  // The creator invites from people with the same role in their district.
  const inviteOpen = isCreator && detail?.status === "open";
  useEffect(() => {
    if (!inviteOpen) return;
    const controller = new AbortController();
    setNearbyError("");
    groupDealsApi
      .nearMembers("district", controller.signal)
      .then((people) => {
        if (!controller.signal.aborted) setNearby(people);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setNearby([]);
        setNearbyError(getApiErrorMessage(err, "Could not load people near you."));
      });
    return () => controller.abort();
  }, [inviteOpen]);

  async function runPreview(
    candidatePrice: string | number,
    targetId: string,
    candidateQty?: string | number | null,
  ) {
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
          undefined,
          candidateQty,
        );
        setSellPreview(res);
      } else {
        const res = await groupDealsApi.previewGroupBuyJoin(
          groupId,
          candidatePrice,
          undefined,
          candidateQty,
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
    const byPhone = inviteBy === "phone";
    const phone = invitePhone.trim();
    if (byPhone ? !phone : !inviteUserId) {
      setError(t(byPhone ? "Enter a phone number to invite." : "Choose someone to invite."));
      return;
    }
    // Exactly one of the two identifies the person; the server checks their role.
    const who = byPhone ? { phone_number: phone } : null;
    setSubmittingInvite(true);
    setError("");
    setNotice("");

    try {
      if (isSell) {
        await groupDealsApi.inviteToGroupSell(groupId, {
          ...(who ?? { farmer_id: inviteUserId }),
          committed_qty_kg: inviteQty.trim(),
          offered_min_price: invitePriceLimit.trim(),
          pickup_note: inviteNote.trim() || null,
        });
      } else {
        await groupDealsApi.inviteToGroupBuy(groupId, {
          ...(who ?? { buyer_id: inviteUserId }),
          qty_kg: inviteQty.trim(),
          offered_max_price: invitePriceLimit.trim(),
          pickup_note: inviteNote.trim() || null,
        });
      }
      setInviteUserId("");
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
    nextStatus: GroupMemberAction,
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
          t("Commitment withdrawn. Update your quantity or price limit below and rejoin."),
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
      <div className="space-y-4" aria-busy="true" aria-label={t("Loading group deal…")}>
        <div className="h-40 animate-pulse rounded-xl border bg-muted/50 motion-reduce:animate-none" />
        <div className="h-28 animate-pulse rounded-xl border bg-muted/40 motion-reduce:animate-none" />
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="space-y-3 rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground" role={error ? "alert" : undefined}>
        <p>{error ? t(error) : t("Group deal not found.")}</p>
        {error && (
          <Button type="button" variant="outline" size="sm" onClick={() => void fetchDetail(false)}>
            <RefreshCw className="size-4" />
            {t("Try again")}
          </Button>
        )}
      </div>
    );
  }

  const finished = detail.status === "fulfilled" || detail.status === "cancelled";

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
              {t("Pool")} #{detail.group_id.slice(0, 8)}
            </h2>
          </div>

          <div className="flex items-center gap-3">
            <div className="text-right">
              <span className="block text-[11px] text-muted-foreground">
                {t(
                  isSell
                    ? "Creator's minimum price"
                    : "Creator's maximum price",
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
                className={`size-4 ${refreshing ? "animate-spin motion-reduce:animate-none" : ""}`}
                aria-hidden="true"
              />
              <span className="sr-only">{t("Refresh")}</span>
            </Button>
          </div>
        </div>

        <QuantityProgressBar curQty={String(detail.cur_qty)} maxQty={detail.max_qty == null ? null : String(detail.max_qty)} />

        <PickupBadge
          pickupMode={detail.pickup_mode}
          pickupLocation={detail.pickup_location ?? null}
        />

        <p className="text-xs text-muted-foreground">
          {t(
            isSell
              ? "The highest minimum price among joined farmers is the group floor. The listing's asking price never changes by itself: only the listing's farmer changes it."
              : "The lowest maximum price among joined buyers is the group ceiling. The listing's asking price never changes by itself.",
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

      {/* Join preview: computed by the server; it never changes the listing's price */}
      {sellPreview && (
        <section
          role="status"
          className={`animate-in fade-in-0 rounded-xl border p-4 text-xs motion-reduce:animate-none ${
            sellPreview.floor_above_asking || sellPreview.exceeds_max_qty
              ? "border-amber-500/50 bg-amber-500/10 text-amber-950 dark:text-amber-200"
              : "border-primary/30 bg-primary/5"
          }`}
        >
          <div className="flex items-start gap-2">
            {sellPreview.floor_above_asking || sellPreview.exceeds_max_qty ? (
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden="true" />
            ) : (
              <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
            )}
            <div className="space-y-1">
              <p className="font-semibold">
                {sellPreview.floor_above_asking
                  ? t("This minimum is above the listing's asking price. The price will not change automatically.")
                  : t("This minimum fits the listing's asking price.")}
              </p>
              <p>
                {t("Group floor")}: ৳{sellPreview.current_group_min} → ৳{sellPreview.new_group_min} ·{" "}
                {t("Listing asking price")}: ৳{sellPreview.asking_price}
              </p>
              <p>
                {t("Group quantity")}: {sellPreview.current_qty} → {sellPreview.new_qty} {t("kg")}
                {sellPreview.max_qty ? ` / ${sellPreview.max_qty} ${t("kg")}` : ""}
              </p>
              {sellPreview.exceeds_max_qty && <p className="font-medium">{t("This would pass the group's maximum quantity.")}</p>}
            </div>
          </div>
        </section>
      )}

      {buyPreview && (
        <section
          role="status"
          className={`animate-in fade-in-0 rounded-xl border p-4 text-xs motion-reduce:animate-none ${
            buyPreview.order_price_conflict || buyPreview.exceeds_max_qty || buyPreview.exceeds_available
              ? "border-amber-500/50 bg-amber-500/10 text-amber-950 dark:text-amber-200"
              : "border-primary/30 bg-primary/5"
          }`}
        >
          <div className="flex items-start gap-2">
            {buyPreview.order_price_conflict || buyPreview.exceeds_max_qty || buyPreview.exceeds_available ? (
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden="true" />
            ) : (
              <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
            )}
            <div className="space-y-1">
              <p className="font-semibold">
                {buyPreview.order_price_conflict
                  ? t("The listing's asking price is above this group ceiling. The price will not change automatically.")
                  : t("The listing's asking price fits this group ceiling.")}
              </p>
              <p>
                {t("Group ceiling")}: ৳{buyPreview.current_group_max} → ৳{buyPreview.new_group_max} ·{" "}
                {t("Listing asking price")}: ৳{buyPreview.asking_price}
              </p>
              <p>
                {t("Group quantity")}: {buyPreview.current_qty} → {buyPreview.new_qty} {t("kg")}
                {buyPreview.max_qty ? ` / ${buyPreview.max_qty} ${t("kg")}` : ""}
              </p>
              {buyPreview.exceeds_max_qty && <p className="font-medium">{t("This would pass the group's maximum quantity.")}</p>}
              {buyPreview.exceeds_available && <p className="font-medium">{t("This would pass the listing's available quantity.")}</p>}
            </div>
          </div>
        </section>
      )}

      {/* CREATOR VIEW */}
      {isCreator ? (
        <div className="space-y-6">
          {/* Creator: All Member Rows */}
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
                  const mStatus = (member.status ?? "requested") as GroupMemberStatus;
                  const badgeStyle =
                    MEMBER_STATUS_BADGE[mStatus] ?? MEMBER_STATUS_BADGE.requested;

                  return (
                    <div
                      key={memberId}
                      className="rounded-lg border bg-muted/30 p-3.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-foreground">
                            {memberId === currentUserId
                              ? t("You (creator)")
                              : member.full_name?.trim() || member.phone_number?.trim() || t("Member")}
                          </span>
                          {memberId !== currentUserId && member.phone_number && (
                            <a
                              href={`tel:${member.phone_number}`}
                              className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
                            >
                              <Phone className="size-3" aria-hidden />
                              {member.phone_number}
                            </a>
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
                            onClick={() => void runPreview(privateLimit, memberId, qty)}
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

                      {memberId !== currentUserId && (mStatus === "joined" || mStatus === "invited") && !finished && (
                        <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-2.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={actingMemberId === memberId}
                            onClick={() =>
                              void handleUpdateMemberStatus(memberId, mStatus === "joined" ? "declined" : "withdrawn")
                            }
                          >
                            {actingMemberId === memberId ? (
                              <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
                            ) : (
                              <X className="size-3.5" />
                            )}
                            {t(mStatus === "joined" ? "Remove from group" : "Take back invitation")}
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Creator: Invite Member Form */}
          {detail.status === "open" && (
            <section className="rounded-xl border bg-card p-5 shadow-xs">
              <h3 className="mb-3 flex items-center gap-1.5 text-base font-semibold">
                <UserPlus className="size-4 text-primary" />
                {t(isSell ? "Invite farmer to pool" : "Invite buyer to pool")}
              </h3>

              <form onSubmit={handleInviteMember} className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5 text-xs font-medium sm:col-span-3">
                    <div role="radiogroup" aria-label={t("Invite by")} className="inline-flex rounded-md border bg-muted/60 p-0.5">
                      {(["near", "phone"] as const).map((method) => (
                        <button
                          key={method}
                          type="button"
                          role="radio"
                          aria-checked={inviteBy === method}
                          onClick={() => setInviteBy(method)}
                          className={`h-8 rounded px-3 text-xs font-medium transition-colors ${
                            inviteBy === method ? "bg-card text-foreground shadow-soft" : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {t(method === "near" ? (isSell ? "Farmer near you" : "Buyer near you") : "Phone number")}
                        </button>
                      ))}
                    </div>
                    {inviteBy === "near" ? (
                      <label className="block">
                        <span className="sr-only">{t(isSell ? "Farmer near you" : "Buyer near you")}</span>
                        <select
                          value={inviteUserId}
                          disabled={nearby === null || nearby.length === 0}
                          onChange={(e) => setInviteUserId(e.target.value)}
                          className={field}
                        >
                          <option value="">
                            {t(nearby === null ? "Loading…" : nearby.length === 0 ? "Nobody near you yet" : "Choose…")}
                          </option>
                          {(nearby ?? []).map((person) => (
                            <option key={person.user_id} value={person.user_id}>
                              {person.full_name}
                            </option>
                          ))}
                        </select>
                        {nearbyError && <span className="mt-1 block text-[11px] text-destructive">{t(nearbyError)}</span>}
                      </label>
                    ) : (
                      <label className="block">
                        <span className="sr-only">{t(isSell ? "Farmer phone number" : "Buyer phone number")}</span>
                        <input
                          type="tel"
                          inputMode="tel"
                          autoComplete="off"
                          value={invitePhone}
                          onChange={(e) => setInvitePhone(e.target.value)}
                          placeholder="017XXXXXXXX"
                          className={field}
                        />
                      </label>
                    )}
                  </div>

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
                      onClick={() => void runPreview(invitePriceLimit, "invite", inviteQty)}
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
          {finished ? (
            <p className="rounded-xl border bg-muted/40 p-4 text-sm text-muted-foreground">
              {t("This group is finished and can no longer be changed.")}
            </p>
          ) : (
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
                    {(NEXT_GROUP_STATUSES[detail.status] ?? [detail.status as GroupStatus]).map((value) => (
                      <option key={value} value={value}>
                        {t(value)}
                      </option>
                    ))}
                  </select>
                  {(groupStatus === "fulfilled" || groupStatus === "cancelled") && groupStatus !== detail.status && (
                    <span className="mt-1 block text-[11px] text-amber-700 dark:text-amber-300">
                      {t("A fulfilled or cancelled group cannot be reopened.")}
                    </span>
                  )}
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
          )}
        </div>
      ) : (
        /* NON-CREATOR MEMBER / VISITOR VIEW (Private limits of others are NEVER shown) */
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

              {/* Invited Highlight Banner */}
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

              {myMemberRow.status === "requested" && currentUserId && !finished && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 p-3.5 text-xs">
                  <span className="text-muted-foreground">
                    {t("Waiting for the group creator to approve your request.")}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={actingMemberId === currentUserId}
                    onClick={() => void handleUpdateMemberStatus(currentUserId, "withdrawn")}
                  >
                    <X className="size-3.5" />
                    {t("Withdraw request")}
                  </Button>
                </div>
              )}

              {/* Locked Commitment Feedback while status === 'joined' */}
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

          {/* Request to Join / Rejoin Form */}
          {detail.status === "open" && canJoin &&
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
                      onClick={() => void runPreview(reqPriceLimit, "self", reqQty)}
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
