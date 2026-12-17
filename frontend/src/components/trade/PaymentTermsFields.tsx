// The payment arrangement proposed with an offer (migration 012): advance, part payment or
// baki. The other side agrees to it only by accepting the offer, so a buyer can propose baki but
// never impose it. The server re-checks everything and computes every amount owed.
import { useId } from "react";
import { useLanguage } from "../language-context";
import { fieldClass } from "../../lib/buyer";
import { formatTaka } from "../../lib/marketplace-query";
import {
  ADVANCE_PRESETS,
  advanceFor,
  needsAdvance,
  needsDueDate,
  termsHint,
  termsLabel,
  type PaymentTerms,
  type TermsDraft,
} from "../../lib/payment-terms";
import { cn } from "../../lib/utils";

const chip =
  "rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Preset shares of the goods total: 0% = nothing before delivery, 100% = full advance. */
const PRESETS = [0, ...ADVANCE_PRESETS, 100];

/** The arrangement for an advance share, keeping "rest by a date" if one was chosen. */
function kindFor(pct: number, dated: boolean): PaymentTerms {
  if (pct >= 100) return "full_advance";
  if (pct <= 0) return dated ? "deferred" : "on_delivery";
  return dated ? "partial_due_date" : "partial_on_delivery";
}

export function PaymentTermsFields({
  draft,
  onChange,
  goodsTotal,
  today,
  role,
  error,
}: {
  /** null: no arrangement (the buyer pays before delivery, as before). */
  draft: TermsDraft | null;
  onChange: (draft: TermsDraft | null) => void;
  goodsTotal: number;
  today: string;
  /** Who is proposing: a buyer proposing baki is told the farmer decides. */
  role: "buyer" | "farmer";
  error?: string | null;
}) {
  const { t } = useLanguage();
  const id = useId();
  const total = Number.isFinite(goodsTotal) && goodsTotal > 0 ? goodsTotal : 0;
  const advance = draft && needsAdvance(draft.terms) ? Number(draft.advance) || 0 : draft?.terms === "full_advance" ? total : 0;
  const later = Math.max(0, total - advance);
  const dated = draft !== null && needsDueDate(draft.terms);

  function preset(pct: number) {
    onChange({ terms: kindFor(pct, dated), advance: pct > 0 && pct < 100 ? advanceFor(total, pct) : "", dueDate: draft?.dueDate ?? "" });
  }

  const activePct =
    draft === null
      ? null
      : draft.terms === "full_advance"
        ? 100
        : draft.terms === "on_delivery" || draft.terms === "deferred"
          ? 0
          : total > 0
            ? Math.round((Number(draft.advance) / total) * 100)
            : null;

  return (
    <fieldset className="space-y-3 rounded-xl border bg-muted/25 p-4" aria-describedby={error ? `${id}-error` : undefined}>
      <legend className="px-1 text-sm font-semibold">
        {t("Payment terms")} <span className="font-normal text-muted-foreground">({t("optional")})</span>
      </legend>

      <div>
        <label htmlFor={`${id}-terms`} className="text-xs font-medium">
          {t("Arrangement")}
        </label>
        <select
          id={`${id}-terms`}
          className={fieldClass}
          value={draft?.terms ?? ""}
          onChange={(e) => {
            const value = e.target.value as PaymentTerms | "";
            if (!value) onChange(null);
            else onChange({ terms: value, advance: draft?.advance ?? "", dueDate: draft?.dueDate ?? "" });
          }}
        >
          <option value="">{t("No arrangement (pay before delivery)")}</option>
          {(["full_advance", "on_delivery", "partial_on_delivery", "partial_due_date", "deferred"] as PaymentTerms[]).map((terms) => (
            <option key={terms} value={terms}>
              {t(termsLabel(terms))}
            </option>
          ))}
        </select>
        {draft && <p className="mt-1 text-xs text-muted-foreground">{t(termsHint(draft.terms))}</p>}
      </div>

      {draft && (
        <div role="group" aria-label={t("Advance")} className="flex flex-wrap gap-2">
          {PRESETS.map((pct) => (
            <button
              key={pct}
              type="button"
              className={cn(chip, activePct === pct ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:border-primary/50")}
              aria-pressed={activePct === pct}
              onClick={() => preset(pct)}
            >
              {pct}%
            </button>
          ))}
          <button
            type="button"
            className={cn(chip, needsAdvance(draft.terms) && !PRESETS.includes(activePct ?? -1) ? "border-primary" : "bg-card")}
            onClick={() => onChange({ terms: kindFor(50, dated), advance: needsAdvance(draft.terms) ? draft.advance : "", dueDate: draft.dueDate })}
          >
            {t("Custom")}
          </button>
        </div>
      )}

      {draft && (
        <div className="grid gap-3 sm:grid-cols-2">
          {needsAdvance(draft.terms) && (
            <div>
              <label htmlFor={`${id}-advance`} className="text-xs font-medium">
                {t("Advance payment")} (৳)
              </label>
              <input
                id={`${id}-advance`}
                inputMode="decimal"
                autoComplete="off"
                className={fieldClass}
                value={draft.advance}
                onChange={(e) => onChange({ ...draft, advance: e.target.value })}
              />
            </div>
          )}
          {dated && (
            <div>
              <label htmlFor={`${id}-due`} className="text-xs font-medium">
                {t("Payment due date")}
              </label>
              <input
                id={`${id}-due`}
                type="date"
                min={today}
                className={fieldClass}
                value={draft.dueDate}
                onChange={(e) => onChange({ ...draft, dueDate: e.target.value })}
              />
            </div>
          )}
        </div>
      )}

      {draft && total > 0 && (
        <dl className="grid grid-cols-2 gap-2 rounded-md bg-card p-3 text-sm" aria-live="polite">
          <div>
            <dt className="text-xs text-muted-foreground">{t("Advance payment")}</dt>
            <dd className="font-semibold">{t(formatTaka(advance.toFixed(2)))}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">{t(dated ? "Outstanding amount" : "On delivery")}</dt>
            <dd className="font-semibold">{t(formatTaka(later.toFixed(2)))}</dd>
          </div>
          <p className="col-span-2 text-xs text-muted-foreground">
            {t("Goods only; delivery and fees are added at checkout. No interest or extra charge.")}
          </p>
        </dl>
      )}

      {draft && dated && (
        <p className="text-xs text-muted-foreground">
          {t(
            role === "buyer"
              ? "Paying later only applies if the farmer accepts this offer."
              : "By sending this offer you agree to be paid by this date.",
          )}
        </p>
      )}

      {error && (
        <p id={`${id}-error`} className="text-xs text-destructive">
          {t(error)}
        </p>
      )}
    </fieldset>
  );
}
