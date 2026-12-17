// Labels, tones and input checks for payments, wallets, COD and finance screens. Pure
// functions (no React) so they can be tested with node --test. The server re-checks every
// input; these checks only give a quick, friendly message before a request is sent.

import type { Tone } from "./trade-format";
export { formatDateTime } from "./trade-format";
import type {
  AccountStatus,
  CollectionStatus,
  OrderPaymentState,
  PaymentStatus,
  PayoutStatus,
  RefundStatus,
  Wallet,
  WalletTransaction,
} from "./payment-types";

export type Labelled = { label: string; tone: Tone };

const PAYMENT_STATUS: Record<PaymentStatus, Labelled> = {
  initiated: { label: "Waiting for bKash", tone: "active" },
  verifying: { label: "Checking with bKash", tone: "active" },
  paid: { label: "Paid", tone: "success" },
  failed: { label: "Payment failed", tone: "danger" },
  cancelled: { label: "Payment cancelled", tone: "neutral" },
  expired: { label: "Payment expired", tone: "neutral" },
  cod_pending: { label: "Cash on delivery", tone: "warning" },
  cash_collected: { label: "Cash collected", tone: "success" },
  cod_failed: { label: "Cash not collected", tone: "danger" },
  cod_cancelled: { label: "Cash on delivery cancelled", tone: "neutral" },
};

const ORDER_STATE: Record<OrderPaymentState, Labelled> = {
  unpaid: { label: "Payment due", tone: "warning" },
  pending: { label: "Payment pending", tone: "active" },
  partially_paid: { label: "Partly paid", tone: "warning" },
  paid: { label: "Paid", tone: "success" },
  cod: { label: "Cash on delivery", tone: "active" },
  refunded: { label: "Refunded", tone: "neutral" },
  not_applicable: { label: "No payment needed", tone: "neutral" },
};

const COLLECTION_STATUS: Record<CollectionStatus, Labelled> = {
  pending: { label: "Cash to collect", tone: "warning" },
  collected: { label: "Cash collected", tone: "active" },
  reconciled: { label: "Reconciled", tone: "success" },
  failed: { label: "Not collected", tone: "danger" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

const REFUND_STATUS: Record<RefundStatus, Labelled> = {
  requested: { label: "Refund requested", tone: "warning" },
  approved: { label: "Refund approved", tone: "active" },
  processing: { label: "Refund processing", tone: "active" },
  completed: { label: "Refunded", tone: "success" },
  rejected: { label: "Refund rejected", tone: "neutral" },
  failed: { label: "Refund failed", tone: "danger" },
};

const PAYOUT_STATUS: Record<PayoutStatus, Labelled> = {
  requested: { label: "Withdrawal requested", tone: "warning" },
  approved: { label: "Approved, sending soon", tone: "active" },
  completed: { label: "Sent", tone: "success" },
  rejected: { label: "Rejected", tone: "danger" },
  failed: { label: "Transfer failed", tone: "danger" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

const ACCOUNT_STATUS: Record<AccountStatus, Labelled> = {
  unverified: { label: "Waiting for verification", tone: "warning" },
  verified: { label: "Verified", tone: "success" },
  rejected: { label: "Rejected", tone: "danger" },
};

const fallback = (value: string): Labelled => ({ label: value, tone: "neutral" });

export const paymentStatusInfo = (status: string): Labelled => PAYMENT_STATUS[status as PaymentStatus] ?? fallback(status);
export const orderPaymentStateInfo = (state: string): Labelled => ORDER_STATE[state as OrderPaymentState] ?? fallback(state);
export const collectionStatusInfo = (status: string): Labelled =>
  COLLECTION_STATUS[status as CollectionStatus] ?? fallback(status);
export const refundStatusInfo = (status: string): Labelled => REFUND_STATUS[status as RefundStatus] ?? fallback(status);
export const payoutStatusInfo = (status: string): Labelled => PAYOUT_STATUS[status as PayoutStatus] ?? fallback(status);
export const accountStatusInfo = (status: string): Labelled => ACCOUNT_STATUS[status as AccountStatus] ?? fallback(status);

export const PAYMENT_METHOD_LABEL: Record<string, string> = {
  bkash: "bKash",
  cod: "Cash on delivery",
  cash: "Cash",
  manual_bkash: "bKash (sent by Biponi)",
};

const TRANSACTION_KIND: Record<string, string> = {
  order_allocation: "Earnings from an order",
  cod_collected: "Cash collected on delivery",
  cod_reconciled: "Cash on delivery settled",
  refund: "Refund adjustment",
  payout_hold: "Withdrawal requested",
  payout_completed: "Withdrawal sent",
  payout_released: "Withdrawal returned to wallet",
  payment_received: "Payment received",
};

export function transactionLabel(tx: Pick<WalletTransaction, "kind" | "account" | "amount">): string {
  if (tx.kind === "cod_reconciled" && tx.account === "wallet_available") return "Earnings now available";
  if (tx.kind === "cod_reconciled" && tx.account === "wallet_pending") return "Moved out of pending";
  return TRANSACTION_KIND[tx.kind] ?? tx.kind;
}

export const ACCOUNT_LABEL: Record<WalletTransaction["account"], string> = {
  wallet_pending: "Pending",
  wallet_available: "Available",
  payout_hold: "On hold",
  cash_held: "Cash in hand",
};

/** A money string as a number (0 for anything that is not a number). */
export function amountOf(value: string | number | null | undefined): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

export const isPositive = (value: string | number | null | undefined) => amountOf(value) > 0.004;

/** A taka amount typed by a person: digits with at most two decimals. */
export function parseAmount(raw: string): { ok: true; value: string } | { ok: false; message: string } {
  const text = raw.trim().replace(/,/g, "");
  if (!text) return { ok: false, message: "Enter an amount." };
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return { ok: false, message: "Enter an amount in taka, like 1250 or 1250.50." };
  const n = Number(text);
  if (!(n > 0)) return { ok: false, message: "The amount must be more than zero." };
  return { ok: true, value: n.toFixed(2) };
}

/** Quick check of a withdrawal against what the wallet shows (the server decides). */
export function validateWithdrawal(
  raw: string,
  wallet: Pick<Wallet, "withdrawable" | "min_withdrawal" | "withdrawal_fee" | "payout_account_status" | "open_withdrawal">,
): { ok: true; value: string } | { ok: false; message: string } {
  if (wallet.payout_account_status !== "verified")
    return { ok: false, message: "Add a bKash number and wait for it to be verified before withdrawing." };
  if (wallet.open_withdrawal) return { ok: false, message: "You already have a withdrawal in progress." };
  const parsed = parseAmount(raw);
  if (!parsed.ok) return parsed;
  const n = Number(parsed.value);
  if (n < amountOf(wallet.min_withdrawal)) return { ok: false, message: "This is below the minimum withdrawal." };
  if (n > amountOf(wallet.withdrawable) + 0.004) return { ok: false, message: "This is more than you can withdraw." };
  if (n <= amountOf(wallet.withdrawal_fee)) return { ok: false, message: "The amount must be more than the withdrawal fee." };
  return parsed;
}

/** Normalise a Bangladeshi bKash number the way the server does: 01XXXXXXXXX. */
export function normaliseBkashNumber(raw: string): string | null {
  let digits = raw.replace(/[\s-]/g, "");
  if (digits.startsWith("+880")) digits = `0${digits.slice(4)}`;
  else if (digits.startsWith("880")) digits = `0${digits.slice(3)}`;
  return /^01[3-9]\d{8}$/.test(digits) ? digits : null;
}

export const isDeliveryCode = (code: string) => /^\d{6}$/.test(code.trim());

/** What bKash put on the return URL (?paymentID=...&status=success|failure|cancel). */
export function readBkashReturn(
  search: string,
): { paymentId: string; status: "success" | "failure" | "cancel" } | null {
  const params = new URLSearchParams(search);
  const paymentId = (params.get("paymentID") ?? params.get("paymentId") ?? "").trim();
  const status = (params.get("status") ?? "").trim().toLowerCase();
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(paymentId)) return null;
  if (status !== "success" && status !== "failure" && status !== "cancel") return null;
  return { paymentId, status };
}

/** Payment statuses that may still change by themselves (poll while showing them). */
export const isSettling = (status: string) => status === "initiated" || status === "verifying";

/** The breakdown rows to show: always subtotal and total, other lines only when not zero. */
export function breakdownRows(b: {
  subtotal: string;
  delivery_fee: string;
  platform_fee: string;
  cod_fee: string;
  discount: string;
}): { label: string; amount: string; negative?: boolean }[] {
  const rows: { label: string; amount: string; negative?: boolean }[] = [{ label: "Crop subtotal", amount: b.subtotal }];
  if (isPositive(b.delivery_fee)) rows.push({ label: "Driver delivery fee", amount: b.delivery_fee });
  if (isPositive(b.platform_fee)) rows.push({ label: "Biponi confirmation fee", amount: b.platform_fee });
  if (isPositive(b.cod_fee)) rows.push({ label: "Cash on delivery fee", amount: b.cod_fee });
  if (isPositive(b.discount)) rows.push({ label: "Discount", amount: b.discount, negative: true });
  return rows;
}


/**
 * Where a payment, wallet or finance notification leads for this role. Without a role (or
 * for a reference the role cannot open) it returns null, so nothing links to a page that
 * would only say "not allowed".
 */
export function paymentNotificationTarget(
  note: { ref_type: string | null; ref_id: string | null },
  role: string | null | undefined,
): string | null {
  if (!role) return null;
  const admin = role === "admin";
  const earner = role === "farmer" || role === "driver";
  switch (note.ref_type) {
    case "order":
      return (role === "buyer" || role === "farmer") && note.ref_id ? `/orders/${encodeURIComponent(note.ref_id)}` : null;
    case "wallet":
      return earner ? "/wallet" : null;
    case "payout":
      return admin ? "/admin/finance?tab=payouts" : earner ? "/wallet?tab=withdrawals" : null;
    case "payout_account":
      return admin ? "/admin/finance?tab=accounts" : earner ? "/wallet?tab=account" : null;
    case "payment":
      return admin ? "/admin/finance?tab=payments" : null;
    case "refund":
      return admin ? "/admin/finance?tab=refunds" : null;
    case "cod":
      return admin ? "/admin/finance?tab=cod" : null;
    default:
      return null;
  }
}
