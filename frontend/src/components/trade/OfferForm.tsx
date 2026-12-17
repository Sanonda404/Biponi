import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { Loader2, Search, ShoppingCart, User, Users, X } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { fieldClass } from "../../lib/buyer";
import { formatTaka } from "../../lib/marketplace-query";
import {
  addDays,
  dhakaToday,
  totalPreview,
  validateOfferTerms,
  type FieldError,
  type OfferForm as OfferFormValues,
} from "../../lib/trade-format";
import type { StartNegotiationBody } from "../../lib/trade-types";
import type { SellingUnit } from "../../lib/marketplace-types";
import { priceInputLabel, quantityInputLabel } from "../../lib/units";
import { TRADE_LIMITS } from "../../lib/trade-types";
import { api, getApiErrorMessage } from "../../api/api";
import { groupDealsApi } from "../../api/groupDealsApi";
import type { PickupMode } from "../../types/groupDeals";
import { cn } from "../../lib/utils";
import { ActionError } from "./TradeBits";
import { PaymentTermsFields } from "./PaymentTermsFields";
import { checkTerms, type TermsDraft } from "../../lib/payment-terms";

export interface NearMember {
  user_id: string;
  full_name: string;
}

type OfferTab = "sole" | "group";
type NearScope = "upazila" | "district";

interface SelectedGroupMember {
  member: NearMember;
  qtyKg: string;
}

async function fetchNearMembers(
  scope: NearScope,
  signal?: AbortSignal,
): Promise<NearMember[]> {
  const { data } = await api.get<NearMember[]>(`/api/group-deals/near_members/${scope}`, {
    signal,
  });
  return Array.isArray(data) ? data : [];
}

/**
 * Offer terms form with Sole Offer and Group Offer tabs on initial negotiation start.
 * Group Offer creates a Group Buy pool, invites selected nearby buyers with per-member
 * qty_kg and shared offered_max_price, and submits the creator's opening offer.
 */
export function OfferForm({
  mode,
  listingId,
  availableKg,
  unit = "kg",
  initial,
  submitLabel,
  onSubmit,
  onCancel,
  role = "buyer",
}: {
  mode: "start" | "counter";
  /** Who is making the offer (the payment-terms note depends on it). */
  role?: "buyer" | "farmer";
  listingId?: string;
  availableKg: string;
  unit?: SellingUnit;
  initial: OfferFormValues;
  submitLabel: string;
  onSubmit: (body: StartNegotiationBody) => Promise<void>;
  onCancel?: () => void;
}) {
  const { t } = useLanguage();
  const id = useId();
  const [form, setForm] = useState<OfferFormValues>(initial);
  const [offerTab, setOfferTab] = useState<OfferTab>("sole");
  const [fieldError, setFieldError] = useState<FieldError | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Migration 012: an optional payment arrangement (advance / part payment / baki).
  const [termsDraft, setTermsDraft] = useState<TermsDraft | null>(null);
  const [termsError, setTermsError] = useState<string | null>(null);

  // Group Buy & nearby member invitation state
  const [nearScope, setNearScope] = useState<NearScope>("upazila");
  const [nearMembers, setNearMembers] = useState<NearMember[]>([]);
  const [loadingNear, setLoadingNear] = useState(false);
  const [nearError, setNearError] = useState<string | null>(null);
  const [memberSearch, setMemberSearch] = useState("");
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [selectedMembers, setSelectedMembers] = useState<SelectedGroupMember[]>(
    [],
  );
  const [sharedOfferedMaxPrice, setSharedOfferedMaxPrice] = useState(
    initial.price || "",
  );
  const [groupMaxQty, setGroupMaxQty] = useState("");
  const [pickupMode, setPickupMode] = useState<PickupMode>("hub_pickup");
  const [pickupLocation, setPickupLocation] = useState("");
  const [memberPickupNote, setMemberPickupNote] = useState("");

  const today = dhakaToday();
  const total = totalPreview(form.price, form.quantity);

  useEffect(() => {
    if (mode !== "start" || offerTab !== "group") return;
    const controller = new AbortController();
    setLoadingNear(true);
    setNearError(null);

    fetchNearMembers(nearScope, controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) {
          setNearMembers(list);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setNearError(
            getApiErrorMessage(err, "Failed to load nearby members."),
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingNear(false);
        }
      });

    return () => controller.abort();
  }, [mode, offerTab, nearScope]);

  const filteredSuggestions = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    const chosenIds = new Set(selectedMembers.map((s) => s.member.user_id));

    return nearMembers
      .filter((m) => !chosenIds.has(m.user_id))
      .filter((m) =>
        q
          ? m.full_name.toLowerCase().includes(q) ||
            m.user_id.toLowerCase().includes(q)
          : true,
      )
      .slice(0, 8);
  }, [nearMembers, memberSearch, selectedMembers]);

  const set = (patch: Partial<OfferFormValues>) => {
    setForm((current) => ({ ...current, ...patch }));
    setFieldError(null);
  };

  function handleAddMember(member: NearMember) {
    setSelectedMembers((prev) => {
      if (prev.some((item) => item.member.user_id === member.user_id)) {
        return prev;
      }
      return [
        ...prev,
        {
          member,
          qtyKg: form.quantity || "",
        },
      ];
    });
    setMemberSearch("");
    setSuggestionsOpen(false);
    setError(null);
  }

  function handleRemoveMember(userId: string) {
    setSelectedMembers((prev) =>
      prev.filter((item) => item.member.user_id !== userId),
    );
  }

  function handleMemberQtyChange(userId: string, qtyKg: string) {
    setSelectedMembers((prev) =>
      prev.map((item) =>
        item.member.user_id === userId ? { ...item, qtyKg } : item,
      ),
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;

    const result = validateOfferTerms(form, { availableKg, today, unit });
    if (!result.ok) {
      setFieldError(result);
      return;
    }

    const isGroupStart = mode === "start" && offerTab === "group";
    let body: StartNegotiationBody = result.value;
    if (!isGroupStart && termsDraft) {
      const goods = Number(totalPreview(result.value.price_per_kg, result.value.quantity_kg) ?? 0);
      const checked = checkTerms(termsDraft, goods, today, result.value.delivery_date);
      if (!checked.ok) {
        setTermsError(checked.message);
        return;
      }
      body = { ...body, ...checked.body };
    }
    setTermsError(null);
    if (isGroupStart) {
      if (!listingId) {
        setError(t("Missing listing reference to start a Group Buy."));
        return;
      }
      if (selectedMembers.length === 0) {
        setError(t("Select at least one nearby buyer for a Group Offer."));
        return;
      }
      const parsedSharedMax = Number(sharedOfferedMaxPrice);
      if (
        sharedOfferedMaxPrice.trim() === "" ||
        Number.isNaN(parsedSharedMax) ||
        parsedSharedMax < 0
      ) {
        setError(
          t("Enter a valid maximum price per kg for invited group members."),
        );
        return;
      }
      for (const entry of selectedMembers) {
        const parsedQty = Number(entry.qtyKg);
        if (
          entry.qtyKg.trim() === "" ||
          Number.isNaN(parsedQty) ||
          parsedQty <= 0
        ) {
          setError(
            t("Enter a valid quantity (kg) for {name}.").replace(
              "{name}",
              entry.member.full_name,
            ),
          );
          return;
        }
      }
    }

    setBusy(true);
    setError(null);

    try {
      if (isGroupStart && listingId) {
        const group = await groupDealsApi.createGroupBuy({
          listing_id: listingId,
          initial_qty_kg: result.value.quantity_kg,
          max_price: result.value.price_per_kg,
          max_qty: groupMaxQty.trim() ? groupMaxQty.trim() : null,
          pickup_mode: pickupMode,
          pickup_location: pickupLocation.trim() || null,
        });

        for (const entry of selectedMembers) {
          await groupDealsApi.inviteToGroupBuy(group.group_id, {
            buyer_id: entry.member.user_id,
            qty_kg: entry.qtyKg.trim(),
            offered_max_price: sharedOfferedMaxPrice.trim(),
            pickup_note: memberPickupNote.trim() || null,
          });
        }
      }

      // Pass creator's initial_qty_kg (validated offer quantity) to start negotiation
      await onSubmit(body);
    } catch (err) {
      setError(
        getApiErrorMessage(err, "Something went wrong. Please try again."),
      );
    } finally {
      setBusy(false);
    }
  }

  const invalid = (f: FieldError["field"]) =>
    fieldError?.field === f ? true : undefined;
  const hint = (f: FieldError["field"]) =>
    fieldError?.field === f ? (
      <p id={`${id}-${f}-error`} className="mt-1 text-xs text-destructive">
        {t(fieldError.message)}
      </p>
    ) : null;
  const describedBy = (f: FieldError["field"]) =>
    fieldError?.field === f ? `${id}-${f}-error` : undefined;

  return (
    <form
      onSubmit={submit}
      noValidate
      className="space-y-4"
      aria-label={t(mode === "start" ? "Make an offer" : "Counteroffer")}
    >
      {mode === "start" && (
        <div
          role="tablist"
          aria-label={t("Offer type")}
          className="grid grid-cols-2 gap-2 rounded-lg border bg-muted/40 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={offerTab === "sole"}
            onClick={() => {
              setOfferTab("sole");
              setError(null);
            }}
            className={cn(
              "flex items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors",
              offerTab === "sole"
                ? "bg-card text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <User className="size-4" />
            {t("Sole Offer")}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={offerTab === "group"}
            onClick={() => {
              setOfferTab("group");
              setError(null);
            }}
            className={cn(
              "flex items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors",
              offerTab === "group"
                ? "bg-card text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Users className="size-4" />
            {t("Group Offer")}
          </button>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={`${id}-price`} className="text-sm font-medium">
            {t(priceInputLabel(unit))}
          </label>
          <input
            id={`${id}-price`}
            inputMode="decimal"
            autoComplete="off"
            className={fieldClass}
            value={form.price}
            onChange={(e) => set({ price: e.target.value })}
            aria-invalid={invalid("price")}
            aria-describedby={describedBy("price")}
          />
          {hint("price")}
        </div>

        <div>
          <label htmlFor={`${id}-quantity`} className="text-sm font-medium">
            {t(
              mode === "start" && offerTab === "group"
                ? "Your initial quantity (kg)"
                : quantityInputLabel(unit),
            )}
          </label>
          <input
            id={`${id}-quantity`}
            inputMode={unit === "piece" ? "numeric" : "decimal"}
            autoComplete="off"
            className={fieldClass}
            value={form.quantity}
            onChange={(e) => set({ quantity: e.target.value })}
            aria-invalid={invalid("quantity")}
            aria-describedby={describedBy("quantity")}
          />
          {hint("quantity")}
        </div>

        <div>
          <label htmlFor={`${id}-date`} className="text-sm font-medium">
            {t("Delivery date")}{" "}
            <span className="font-normal text-muted-foreground">
              ({t("optional")})
            </span>
          </label>
          <input
            id={`${id}-date`}
            type="date"
            min={today}
            max={addDays(today, TRADE_LIMITS.maxDeliveryDays)}
            className={fieldClass}
            value={form.deliveryDate}
            onChange={(e) => set({ deliveryDate: e.target.value })}
            aria-invalid={invalid("deliveryDate")}
            aria-describedby={describedBy("deliveryDate")}
          />
          {hint("deliveryDate")}
        </div>

        <div className="rounded-md bg-muted p-3 text-sm" aria-live="polite">
          <p className="text-xs text-muted-foreground">
            {t("Total (estimate)")}
          </p>
          <p className="font-display text-xl font-semibold text-primary">
            {total ? t(formatTaka(total)) : "—"}
          </p>
        </div>
      </div>

      {/* Group Offer Builder Section */}
      {mode === "start" && offerTab === "group" && (
        <section className="space-y-4 rounded-xl border bg-muted/25 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                <ShoppingCart className="size-4 text-primary" />
                {t("Create Group Buy & Invite Nearby Buyers")}
              </h3>
              <p className="text-xs text-muted-foreground">
                {t(
                  "Your quantity above starts the pool; each invited buyer gets their own quantity below.",
                )}
              </p>
            </div>

            <div className="flex rounded-lg border bg-card p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setNearScope("upazila")}
                className={cn(
                  "rounded-md px-2.5 py-1 font-medium transition-colors",
                  nearScope === "upazila"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t("Same Upazila")}
              </button>
              <button
                type="button"
                onClick={() => setNearScope("district")}
                className={cn(
                  "rounded-md px-2.5 py-1 font-medium transition-colors",
                  nearScope === "district"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t("Same District")}
              </button>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor={`${id}-shared-max-price`}
                className="text-xs font-medium"
              >
                {t("Offered max price per kg (for invited members)")}
              </label>
              <input
                id={`${id}-shared-max-price`}
                type="number"
                min="0"
                step="0.01"
                className={fieldClass}
                value={sharedOfferedMaxPrice}
                onChange={(e) => setSharedOfferedMaxPrice(e.target.value)}
                placeholder="40.00"
              />
            </div>

            <div>
              <label
                htmlFor={`${id}-group-max-qty`}
                className="text-xs font-medium"
              >
                {t("Group max quantity cap (kg, optional)")}
              </label>
              <input
                id={`${id}-group-max-qty`}
                type="number"
                min="0.01"
                step="0.01"
                className={fieldClass}
                value={groupMaxQty}
                onChange={(e) => setGroupMaxQty(e.target.value)}
                placeholder={t("Uncapped")}
              />
            </div>

            <div>
              <label
                htmlFor={`${id}-pickup-mode`}
                className="text-xs font-medium"
              >
                {t("Pickup mode")}
              </label>
              <select
                id={`${id}-pickup-mode`}
                className={fieldClass}
                value={pickupMode}
                onChange={(e) => setPickupMode(e.target.value as PickupMode)}
              >
                <option value="hub_pickup">{t("Hub Pickup")}</option>
                <option value="shared_transport">
                  {t("Shared Transport")}
                </option>
                <option value="seller_pickup">{t("Seller Pickup")}</option>
              </select>
            </div>

            <div>
              <label
                htmlFor={`${id}-pickup-location`}
                className="text-xs font-medium"
              >
                {t("Pickup location / hub (optional)")}
              </label>
              <input
                id={`${id}-pickup-location`}
                type="text"
                className={fieldClass}
                value={pickupLocation}
                onChange={(e) => setPickupLocation(e.target.value)}
                placeholder={t("e.g. Local collection hub")}
              />
            </div>
          </div>

          {/* Search & Autocomplete Suggestions for Nearby Members */}
          <div className="relative">
            <label
              htmlFor={`${id}-near-search`}
              className="text-xs font-medium"
            >
              {t("Search nearby buyers by name")}
            </label>
            <div className="relative mt-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <input
                id={`${id}-near-search`}
                type="text"
                autoComplete="off"
                className={cn(fieldClass, "pl-9")}
                value={memberSearch}
                onFocus={() => setSuggestionsOpen(true)}
                onBlur={() => {
                  window.setTimeout(() => setSuggestionsOpen(false), 150);
                }}
                onChange={(e) => {
                  setMemberSearch(e.target.value);
                  setSuggestionsOpen(true);
                }}
                placeholder={
                  loadingNear
                    ? t("Loading nearby members…")
                    : t("Type a buyer name to filter…")
                }
              />
            </div>

            {nearError && (
              <p className="mt-1 text-xs text-destructive">{t(nearError)}</p>
            )}

            {suggestionsOpen && !loadingNear && (
              <div
                role="listbox"
                aria-label={t("Nearby member suggestions")}
                className="z-20 mt-1 max-h-48 overflow-y-auto rounded-lg border bg-popover shadow-md"
              >
                {filteredSuggestions.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-muted-foreground">
                    {t("No matching nearby buyers found.")}
                  </p>
                ) : (
                  filteredSuggestions.map((m) => (
                    <button
                      key={m.user_id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleAddMember(m);
                      }}
                      className="flex w-full items-center justify-between px-3 py-2 text-left text-xs transition-colors hover:bg-muted"
                    >
                      <span className="font-medium text-foreground">
                        {m.full_name}
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {m.user_id.slice(0, 8)}…
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Selected Members with Per-Member Quantity */}
          {selectedMembers.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-medium">
                {t("Selected buyers")} ({selectedMembers.length})
              </p>
              <div className="space-y-2">
                {selectedMembers.map(({ member, qtyKg }) => (
                  <div
                    key={member.user_id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{member.full_name}</p>
                      <p className="font-mono text-[11px] text-muted-foreground">
                        {member.user_id}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <label className="flex items-center gap-1.5 text-xs">
                        <span className="text-muted-foreground">
                          {t("Qty (kg)")}:
                        </span>
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={qtyKg}
                          onChange={(e) =>
                            handleMemberQtyChange(member.user_id, e.target.value)
                          }
                          className="w-24 rounded-md border bg-background px-2 py-1 text-xs"
                          aria-label={`${member.full_name} ${t("Qty (kg)")}`}
                        />
                      </label>

                      <button
                        type="button"
                        onClick={() => handleRemoveMember(member.user_id)}
                        className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-destructive"
                        aria-label={`${t("Remove")} ${member.full_name}`}
                      >
                        <X className="size-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div>
                <label
                  htmlFor={`${id}-member-note`}
                  className="text-xs font-medium"
                >
                  {t("Invite pickup note (optional)")}
                </label>
                <input
                  id={`${id}-member-note`}
                  type="text"
                  className={fieldClass}
                  value={memberPickupNote}
                  onChange={(e) => setMemberPickupNote(e.target.value)}
                  placeholder={t("e.g. Sharing van from main bazaar")}
                />
              </div>
            </div>
          )}
        </section>
      )}

      <div>
        <label htmlFor={`${id}-terms`} className="text-sm font-medium">
          {t("Delivery terms")}{" "}
          <span className="font-normal text-muted-foreground">
            ({t("optional")})
          </span>
        </label>
        <input
          id={`${id}-terms`}
          maxLength={TRADE_LIMITS.terms}
          className={fieldClass}
          value={form.terms}
          placeholder={t("For example: pickup from the collection point")}
          onChange={(e) => set({ terms: e.target.value })}
          aria-invalid={invalid("terms")}
        />
        {hint("terms")}
      </div>

      {!(mode === "start" && offerTab === "group") && (
        <PaymentTermsFields
          draft={termsDraft}
          onChange={(next) => {
            setTermsDraft(next);
            setTermsError(null);
          }}
          goodsTotal={Number(total ?? 0)}
          today={today}
          role={role}
          error={termsError}
        />
      )}

      {mode === "start" && (
        <div>
          <label htmlFor={`${id}-message`} className="text-sm font-medium">
            {t("Message to the farmer")}{" "}
            <span className="font-normal text-muted-foreground">
              ({t("optional")})
            </span>
          </label>
          <textarea
            id={`${id}-message`}
            rows={3}
            maxLength={TRADE_LIMITS.message}
            className={fieldClass}
            value={form.message ?? ""}
            onChange={(e) => set({ message: e.target.value })}
            aria-invalid={invalid("message")}
          />
          {hint("message")}
        </div>
      )}

      <ActionError message={error} />

      <div className="flex flex-wrap justify-end gap-2">
        {onCancel && (
          <Button
            type="button"
            variant="ghost"
            onClick={onCancel}
            disabled={busy}
          >
            {t("Cancel")}
          </Button>
        )}
        <Button type="submit" disabled={busy}>
          {busy && <Loader2 className="animate-spin" />}
          {t(
            mode === "start" && offerTab === "group"
              ? "Create Group & Send Offer"
              : submitLabel,
          )}
        </Button>
      </div>
    </form>
  );
}