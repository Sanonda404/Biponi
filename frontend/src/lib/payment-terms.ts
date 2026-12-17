// Payment arrangements agreed in a negotiation (migration 012): advance, part payment and baki.
// The server checks and stores the terms and computes every amount owed; these helpers only
// build the proposal and label what the server returns. No interest, no lending: the farmer
// simply agrees to be paid later, and only the farmer can agree to that.

export type PaymentTerms = "full_advance" | "on_delivery" | "partial_on_delivery" | "partial_due_date" | "deferred";

export const TERMS: readonly PaymentTerms[] = ["on_delivery", "full_advance", "partial_on_delivery", "partial_due_date", "deferred"];

const LABELS: Record<PaymentTerms, string> = {
  full_advance: "Full advance",
  on_delivery: "Pay on delivery",
  partial_on_delivery: "Part advance, rest on delivery",
  partial_due_date: "Part advance, rest by a date",
  deferred: "Pay later by a date (baki)",
};

const HINTS: Record<PaymentTerms, string> = {
  full_advance: "The buyer pays everything before delivery.",
  on_delivery: "The buyer pays everything on delivery, by bKash or in cash to the driver.",
  partial_on_delivery: "An advance before delivery; the rest on delivery.",
  partial_due_date: "An advance before delivery; the rest by the agreed date.",
  deferred: "Nothing before delivery; everything by the agreed date. Only if the farmer agrees.",
};

export function termsLabel(terms: string | null | undefined): string {
  return terms && terms in LABELS ? LABELS[terms as PaymentTerms] : "No arrangement";
}

export function termsHint(terms: PaymentTerms): string {
  return HINTS[terms];
}

export const needsAdvance = (terms: PaymentTerms) => terms === "partial_on_delivery" || terms === "partial_due_date";
export const needsDueDate = (terms: PaymentTerms) => terms === "partial_due_date" || terms === "deferred";

/** Advance presets as a share of the goods total. 100% is "Full advance", 0% is "on delivery". */
export const ADVANCE_PRESETS = [25, 50, 75] as const;

/** Taka (2 decimals, as a string) for a percentage of a goods total, rounded half up. */
export function advanceFor(total: number, pct: number): string {
  if (!Number.isFinite(total) || total <= 0) return "0.00";
  return (Math.round(total * pct) / 100).toFixed(2);
}

export interface TermsDraft {
  terms: PaymentTerms;
  advance: string; // taka, only used by the part-advance arrangements
  dueDate: string; // yyyy-mm-dd, only used by the dated arrangements
}

export type TermsCheck = { ok: true; body: TermsBody } | { ok: false; message: string };

export interface TermsBody {
  payment_terms: PaymentTerms;
  advance_amount: string | null;
  balance_due_date: string | null;
}

/**
 * Light checks before sending (the server repeats them and has the last word): a part advance
 * between 0 and the total, a due date for the dated arrangements, within 180 days.
 */
export function checkTerms(draft: TermsDraft, goodsTotal: number, today: string, deliveryDate?: string | null): TermsCheck {
  const { terms } = draft;
  let advance: string | null = null;
  if (needsAdvance(terms)) {
    const value = Number(draft.advance);
    if (!Number.isFinite(value) || value <= 0 || value >= goodsTotal) {
      return { ok: false, message: "The advance must be more than 0 and less than the total for a part payment." };
    }
    advance = value.toFixed(2);
  }
  let due: string | null = null;
  if (needsDueDate(terms)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.dueDate)) return { ok: false, message: "Choose the date by which the rest will be paid." };
    const earliest = deliveryDate && deliveryDate > today ? deliveryDate : today;
    const limit = new Date(`${today}T00:00:00Z`);
    limit.setUTCDate(limit.getUTCDate() + 180);
    if (draft.dueDate < earliest || draft.dueDate > limit.toISOString().slice(0, 10)) {
      return { ok: false, message: "The payment date must be after the delivery date and within 180 days." };
    }
    due = draft.dueDate;
  }
  return { ok: true, body: { payment_terms: terms, advance_amount: advance, balance_due_date: due } };
}

/** The payment-state words the server uses, as labels. */
export const STATE_LABELS: Record<string, string> = {
  unpaid: "Not paid",
  advance_due: "Advance due",
  partially_paid: "Partly paid",
  balance_due: "Balance due",
  overdue: "Overdue",
  paid: "Paid",
  pending: "Payment being checked",
  cod: "Cash on delivery",
  refunded: "Refunded",
  refund_due: "Refund due",
  not_applicable: "No payment",
};

export function stateLabel(state: string | null | undefined): string {
  return (state && STATE_LABELS[state]) || "Not paid";
}

const STATE_TONES: Record<string, "neutral" | "active" | "success" | "warning" | "danger"> = {
  overdue: "danger",
  advance_due: "warning",
  balance_due: "warning",
  partially_paid: "active",
  unpaid: "neutral",
  paid: "success",
  pending: "active",
  cod: "warning",
  refunded: "neutral",
  refund_due: "warning",
  not_applicable: "neutral",
};

/** A payment-state word as a label and a pill tone. */
export function stateInfo(state: string | null | undefined): { label: string; tone: "neutral" | "active" | "success" | "warning" | "danger" } {
  return { label: stateLabel(state), tone: (state && STATE_TONES[state]) || "neutral" };
}
