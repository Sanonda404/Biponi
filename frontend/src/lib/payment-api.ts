// Payments, wallet, COD and admin finance API: one function per endpoint. The browser never
// sends a buyer, farmer, driver or user id, an amount it computed, a payment status or a
// balance: the server works all of those out from the signed-in account and the database.
// Amounts the browser does send (COD cash collected, a withdrawal, an admin refund split) are
// only checked against what the server computed.

import { apiRequest } from "./api";
import { queryString } from "./review-api";
import type {
  AdminCod,
  AdminPayment,
  AdminPaymentDetail,
  AdminPayout,
  AdminPayoutAccount,
  AdminRefund,
  AuditEntry,
  BakiRow,
  BakiSummary,
  CodTask,
  FinanceOverview,
  FinanceSettings,
  FinanceSettingsInput,
  OrderPayment,
  OrderPaymentBadge,
  Page,
  Payment,
  PaymentConfig,
  PaymentDetail,
  PaymentListItem,
  PayoutAccount,
  PayoutAccountInput,
  ReconcileResult,
  Refund,
  RefundSplit,
  StartPaymentResult,
  Wallet,
  WalletTransaction,
  Withdrawal,
} from "./payment-types";

const id = encodeURIComponent;

const post = <T>(path: string, body?: unknown, signal?: AbortSignal) =>
  apiRequest<T>(path, { method: "POST", ...(body === undefined ? {} : { body }), signal });

/** A fresh key for one user action; send the same key again when retrying that action. */
export function newIdempotencyKey(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** The order ids as repeated query parameters (?order_ids=a&order_ids=b). */
export function orderIdsQuery(orderIds: string[]): string {
  const search = new URLSearchParams();
  for (const orderId of orderIds) search.append("order_ids", orderId);
  return `?${search.toString()}`;
}

export const paymentApi = {
  config: (signal?: AbortSignal) => apiRequest<PaymentConfig>("/api/payments/config", { signal }),
  mine: (page = 1, signal?: AbortSignal) =>
    apiRequest<Page<PaymentListItem>>(`/api/payments/me${queryString({ page, page_size: 20 })}`, { signal }),
  badges: (orderIds: string[], signal?: AbortSignal) =>
    orderIds.length === 0
      ? Promise.resolve<OrderPaymentBadge[]>([])
      : apiRequest<OrderPaymentBadge[]>(`/api/payments/order-status${orderIdsQuery(orderIds.slice(0, 100))}`, { signal }),
  /** What bKash put on the return URL; the server verifies the payment with bKash itself. */
  bkashCallback: (paymentId: string, status: "success" | "failure" | "cancel", signal?: AbortSignal) =>
    post<Payment>("/api/payments/bkash/callback", { payment_id: paymentId, status }, signal),
  payment: (paymentId: string, signal?: AbortSignal) =>
    apiRequest<PaymentDetail>(`/api/payments/${id(paymentId)}`, { signal }),
  cancel: (paymentId: string) => post<Payment>(`/api/payments/${id(paymentId)}/cancel`),

  order: (orderId: string, signal?: AbortSignal) =>
    apiRequest<OrderPayment>(`/api/orders/${id(orderId)}/payment`, { signal }),
  /** pay: "due_now" = what the agreed terms ask for now; "all" = everything still owed; "fee" = only the
   * Biponi confirmation fee. The server sets the amount. */
 /*  startBkash: (orderId: string, idempotencyKey: string, pay: "due_now" | "all" | "fee" = "due_now") =>
    post<StartPaymentResult>(`/api/orders/${id(orderId)}/payments/bkash`, { idempotency_key: idempotencyKey, pay }),*/
  baki: (signal?: AbortSignal) => apiRequest<BakiSummary>("/api/payments/baki", { signal }),
  adminBaki: (signal?: AbortSignal) => apiRequest<BakiSummary>("/api/admin/baki", { signal }),
  remindBaki: (orderId: string) => post<BakiRow>(`/api/payments/baki/${id(orderId)}/remind`),
  chooseCod: (orderId: string, idempotencyKey: string) =>
    post<OrderPayment>(`/api/orders/${id(orderId)}/payments/cod`, { idempotency_key: idempotencyKey }),
  confirmReceipt: (orderId: string) => post<OrderPayment>(`/api/orders/${id(orderId)}/confirm-receipt`),
  requestRefund: (orderId: string, reason: string) =>
    post<Refund>(`/api/orders/${id(orderId)}/refund-requests`, { reason }),

  codTask: (orderId: string, signal?: AbortSignal) => apiRequest<CodTask>(`/api/orders/${id(orderId)}/cod`, { signal }),
  collectCod: (orderId: string, amount: string, code: string) =>
    post<CodTask>(`/api/orders/${id(orderId)}/cod/collect`, { amount, code }),
  failCod: (orderId: string, reason: string) => post<CodTask>(`/api/orders/${id(orderId)}/cod/fail`, { reason }),
  startBkash: (orderId: string, idempotencyKey: string, pay: "due_now" | "all" | "fee" = "due_now") =>
    post<StartPaymentResult>(`/api/orders/${id(orderId)}/payments/bkash`, { idempotency_key: idempotencyKey, pay }),
  /** Dev/sandbox-only instant bKash completion; backend rejects when BKASH_MOCK_MODE is off or in production. */
  payBkashMock: (orderId: string, idempotencyKey: string, pay: "due_now" | "all" | "fee" = "due_now") =>
    post<Payment>(`/api/orders/${id(orderId)}/payments/bkash/mock`, { idempotency_key: idempotencyKey, pay }),

  payDriverFareMock: (jobId: string, idempotencyKey: string) =>
    post<Payment>(`/api/transports/${id(jobId)}/payments/bkash/mock`, { idempotency_key: idempotencyKey }),
};

export const walletApi = {
  wallet: (signal?: AbortSignal) => apiRequest<Wallet>("/api/wallet", { signal }),
  transactions: (page = 1, signal?: AbortSignal) =>
    apiRequest<Page<WalletTransaction>>(`/api/wallet/transactions${queryString({ page, page_size: 20 })}`, { signal }),
  payoutAccount: (signal?: AbortSignal) => apiRequest<PayoutAccount | null>("/api/wallet/payout-account", { signal }),
  setPayoutAccount: (body: PayoutAccountInput) =>
    apiRequest<PayoutAccount>("/api/wallet/payout-account", { method: "PUT", body }),
  withdrawals: (page = 1, signal?: AbortSignal) =>
    apiRequest<Page<Withdrawal>>(`/api/wallet/withdrawals${queryString({ page, page_size: 20 })}`, { signal }),
  requestWithdrawal: (amount: string, idempotencyKey: string) =>
    post<Withdrawal>("/api/wallet/withdrawals", { amount, idempotency_key: idempotencyKey }),
  cancelWithdrawal: (payoutId: string) => post<Withdrawal>(`/api/wallet/withdrawals/${id(payoutId)}/cancel`),
  cod: (page = 1, signal?: AbortSignal) =>
    apiRequest<Page<CodTask>>(`/api/wallet/cod${queryString({ page, page_size: 20 })}`, { signal }),
};

const ADMIN = "/api/admin/finance";

export const financeAdminApi = {
  overview: (signal?: AbortSignal) => apiRequest<FinanceOverview>(`${ADMIN}/overview`, { signal }),
  payments: (filters: { status?: string; method?: string; q?: string; page?: number }, signal?: AbortSignal) =>
    apiRequest<Page<AdminPayment>>(`${ADMIN}/payments${queryString({ ...filters, page_size: 20 })}`, { signal }),
  payment: (paymentId: string, signal?: AbortSignal) =>
    apiRequest<AdminPaymentDetail>(`${ADMIN}/payments/${id(paymentId)}`, { signal }),
  reconcilePayments: () => post<ReconcileResult>(`${ADMIN}/payments/reconcile`),

  refunds: (filters: { status?: string; page?: number }, signal?: AbortSignal) =>
    apiRequest<Page<AdminRefund>>(`${ADMIN}/refunds${queryString({ ...filters, page_size: 20 })}`, { signal }),
  createRefund: (orderId: string, body: RefundSplit & { reason: string }) =>
    post<Refund>(`${ADMIN}/orders/${id(orderId)}/refunds`, body),
  approveRefund: (refundId: string, body: RefundSplit) => post<Refund>(`${ADMIN}/refunds/${id(refundId)}/approve`, body),
  rejectRefund: (refundId: string, reason: string) => post<Refund>(`${ADMIN}/refunds/${id(refundId)}/reject`, { reason }),
  processRefund: (refundId: string, reference?: { reference: string; note?: string | null }) =>
    post<Refund>(`${ADMIN}/refunds/${id(refundId)}/process`, reference),

  payouts: (filters: { status?: string; page?: number }, signal?: AbortSignal) =>
    apiRequest<Page<AdminPayout>>(`${ADMIN}/payouts${queryString({ ...filters, page_size: 20 })}`, { signal }),
  approvePayout: (payoutId: string, note?: string | null) =>
    post<AdminPayout>(`${ADMIN}/payouts/${id(payoutId)}/approve`, { note: note || null }),
  rejectPayout: (payoutId: string, reason: string) => post<AdminPayout>(`${ADMIN}/payouts/${id(payoutId)}/reject`, { reason }),
  completePayout: (payoutId: string, reference: string, note?: string | null) =>
    post<AdminPayout>(`${ADMIN}/payouts/${id(payoutId)}/complete`, { reference, note: note || null }),
  failPayout: (payoutId: string, reason: string) => post<AdminPayout>(`${ADMIN}/payouts/${id(payoutId)}/fail`, { reason }),

  payoutAccounts: (filters: { status?: string; page?: number }, signal?: AbortSignal) =>
    apiRequest<Page<AdminPayoutAccount>>(`${ADMIN}/payout-accounts${queryString({ ...filters, page_size: 20 })}`, { signal }),
  verifyAccount: (userId: string) => post<AdminPayoutAccount>(`${ADMIN}/payout-accounts/${id(userId)}/verify`),
  rejectAccount: (userId: string, reason: string) =>
    post<AdminPayoutAccount>(`${ADMIN}/payout-accounts/${id(userId)}/reject`, { reason }),

  cod: (filters: { status?: string; page?: number }, signal?: AbortSignal) =>
    apiRequest<Page<AdminCod>>(`${ADMIN}/cod${queryString({ ...filters, page_size: 20 })}`, { signal }),
  reconcileCod: (collectionId: string, remittedAmount: string, reference: string) =>
    post<AdminCod>(`${ADMIN}/cod/${id(collectionId)}/reconcile`, { remitted_amount: remittedAmount, reference }),
  unlockCod: (collectionId: string) => post<AdminCod>(`${ADMIN}/cod/${id(collectionId)}/unlock`),

  settings: (signal?: AbortSignal) => apiRequest<FinanceSettings>(`${ADMIN}/settings`, { signal }),
  settingsHistory: (signal?: AbortSignal) => apiRequest<FinanceSettings[]>(`${ADMIN}/settings/history`, { signal }),
  updateSettings: (body: FinanceSettingsInput) => apiRequest<FinanceSettings>(`${ADMIN}/settings`, { method: "PUT", body }),
  audit: (page = 1, signal?: AbortSignal) =>
    apiRequest<Page<AuditEntry>>(`${ADMIN}/audit${queryString({ page, page_size: 30 })}`, { signal }),
};
