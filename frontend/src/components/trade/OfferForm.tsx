import { useId, useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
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
import { ActionError } from "./TradeBits";

/**
 * Offer terms form, used to open a negotiation (with an optional message) and to make a
 * counteroffer. Values stay in the form when the submit fails (e.g. a 409 after which
 * the caller reloads the negotiation), so nothing has to be typed again.
 */
export function OfferForm({
  mode,
  availableKg,
  unit = "kg",
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  mode: "start" | "counter";
  availableKg: string;
  /** The listing's selling unit: the price is per unit, pieces are whole numbers. */
  unit?: SellingUnit;
  initial: OfferFormValues;
  submitLabel: string;
  onSubmit: (body: StartNegotiationBody) => Promise<void>;
  onCancel?: () => void;
}) {
  const { t } = useLanguage();
  const id = useId();
  const [form, setForm] = useState<OfferFormValues>(initial);
  const [fieldError, setFieldError] = useState<FieldError | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const today = dhakaToday();
  const total = totalPreview(form.price, form.quantity);

  const set = (patch: Partial<OfferFormValues>) => {
    setForm((current) => ({ ...current, ...patch }));
    setFieldError(null);
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const result = validateOfferTerms(form, { availableKg, today, unit });
    if (!result.ok) {
      setFieldError(result);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit(result.value);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const invalid = (field: FieldError["field"]) => (fieldError?.field === field ? true : undefined);
  const hint = (field: FieldError["field"]) =>
    fieldError?.field === field ? (
      <p id={`${id}-${field}-error`} className="mt-1 text-xs text-destructive">
        {t(fieldError.message)}
      </p>
    ) : null;
  const describedBy = (field: FieldError["field"]) => (fieldError?.field === field ? `${id}-${field}-error` : undefined);

  return (
    <form onSubmit={submit} noValidate className="space-y-4" aria-label={t(mode === "start" ? "Make an offer" : "Counteroffer")}>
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
            {t(quantityInputLabel(unit))}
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
            {t("Delivery date")} <span className="font-normal text-muted-foreground">({t("optional")})</span>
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
          <p className="text-xs text-muted-foreground">{t("Total (estimate)")}</p>
          <p className="font-display text-xl font-semibold text-primary">{total ? t(formatTaka(total)) : "—"}</p>
        </div>
      </div>
      <div>
        <label htmlFor={`${id}-terms`} className="text-sm font-medium">
          {t("Delivery terms")} <span className="font-normal text-muted-foreground">({t("optional")})</span>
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
      {mode === "start" && (
        <div>
          <label htmlFor={`${id}-message`} className="text-sm font-medium">
            {t("Message to the farmer")} <span className="font-normal text-muted-foreground">({t("optional")})</span>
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
          <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
            {t("Cancel")}
          </Button>
        )}
        <Button type="submit" disabled={busy}>
          {busy && <Loader2 className="animate-spin" />}
          {t(submitLabel)}
        </Button>
      </div>
    </form>
  );
}
