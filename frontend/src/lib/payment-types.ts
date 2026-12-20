// Types for the payment, wallet, COD and admin finance API (backend migration 009).
// Amounts arrive as strings with two decimals ("1250.00"); the browser only shows them and
// never computes a charge, a commission or a balance of its own.

export type Money = string;

export type PaymentMethod = "bkash" | "cod";
export type PaymentStatus =
  | "initiated"
  | "verifying"
  | "paid"
  | "failed"
  | "cancelled"
  | "expired"
  | "cod_pending"
  | "cash_collected"
  | "cod_failed"
  | "cod_cancelled";
export type CollectionStatus = "pending" | "collected" | "reconciled" | "failed" | "cancelled";
export type RefundStatus = "requested" | "approved" | "processing" | "completed" | "rejected" | "failed";
export type PayoutStatus = "requested" | "approved" | "completed" | "rejected" | "failed" | "cancelled";
export type AccountStatus = "unverified" | "verified" | "rejected";
export type OrderPaymentState = "unpaid" | "pending" | "partially_paid" | "paid" | "cod" | "refunded" | "not_applicable";

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  pages: number;
}

export interface Breakdown {
  subtotal: Money;
  delivery_fee: Money;
  platform_fee: Money;
  cod_fee: Money;
  discount: Money;
  total: Money;
}

export interface Payment {
  payment_id: string;
  order_id: string;
  method: PaymentMethod;
  status: PaymentStatus;
  amount: Money;
  currency: string;
  breakdown: Breakdown;
  provider_trx_id: string | null;
  payer_account: string | null;
  redirect_url: string | null;
  failure_reason: string | null;
  refunded_amount: Money;
  expires_at: string | null;
  paid_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PaymentEvent {
  kind: string;
  from_status: string | null;
  to_status: string | null;
  created_at: string;
}

export interface CodInfo {
  collection_id: string;
  status: CollectionStatus;
  amount_expected: Money | null;
  amount_collected: Money | null;
  /** Only the buyer sees it; they read it out on handover. */
  delivery_code: string | null;
  collector: "driver" | "farmer" | null;
  locked: boolean;
  collected_at: string | null;
  reconciled_at: string | null;
  failure_reason: string | null;
}

export interface Refund {
  refund_id: string;
  order_id: string;
  payment_id: string;
  method: "bkash" | "cash";
  status: RefundStatus;
  amount: Money;
  product_amount: Money;
  delivery_amount: Money;
  fee_amount: Money;
  reason: string;
  decision_note: string | null;
  provider_refund_trx_id: string | null;
  reference: string | null;
  failure_reason: string | null;
  created_at: string;
  decided_at: string | null;
  completed_at: string | null;
}

export interface PaymentOptions {
  bkash: boolean;
  bkash_reason: string | null;
  cod: boolean;
  cod_reason: string | null;
  /** What is due now with each method (the COD fee applies to cash only). */
  bkash_amount: Money;
  cod_amount: Money;
  /** The agreed arrangement (migration 012) and what it asks for now and later (server-computed). */
  payment_terms?: string | null;
  advance_amount?: Money | null;
  due_now?: Money;
  due_later?: Money;
  balance_due_date?: string | null;
  overdue?: boolean;
  partial_allowed?: boolean;
  /** The Biponi confirmation fee: its amount, what is left, and whether it is paid (transport waits for it). */
  confirmation_fee?: Money;
  confirmation_fee_left?: Money;
  confirmation_fee_paid?: boolean;
}

export interface OrderPayment {
  order_id: string;
  my_role: "buyer" | "farmer";
  order_status: string;
  state: OrderPaymentState;
  charges: Breakdown;
  paid: Money;
  refunded: Money;
  due: Money;
  delivery_fee_pending: boolean;
  delivery_fee_payer: "buyer" | "farmer" | null;
  group_deal_open: boolean;
  options: PaymentOptions;
  live_payment: Payment | null;
  payments: Payment[];
  cod: CodInfo | null;
  refunds: Refund[];
  can_confirm_receipt: boolean;
  can_request_refund: boolean;
  crop_name: string | null;
  counterparty_name: string | null;
  /** advance_due, balance_due, overdue, partially_paid, ... (see lib/payment-terms STATE_LABELS). */
  terms_state?: string;
}

/** One order that still owes money (বাকি), from GET /api/payments/baki or /api/admin/baki. */
export interface BakiRow {
  order_id: string;
  crop_name: string | null;
  buyer_name: string | null;
  farmer_name: string | null;
  order_status: string;
  payment_terms: string | null;
  advance_amount: Money | null;
  balance_due_date: string | null;
  total: Money;
  paid: Money;
  outstanding: Money;
  product_outstanding: Money;
  delivery_outstanding: Money;
  due_now: Money;
  due_later: Money;
  overdue: boolean;
  state: string;
  last_reminded_at: string | null;
  can_remind: boolean;
}

export interface BakiSummary {
  role: "buyer" | "farmer" | "admin";
  items: BakiRow[];
  total_outstanding: Money;
  total_overdue: Money;
  overdue_count: number;
}

export interface PaymentDetail extends Payment {
  events: PaymentEvent[];
  crop_name: string | null;
  farmer_name: string | null;
}

export interface PaymentListItem extends Payment {
  crop_name: string | null;
  farmer_name: string | null;
}

export interface StartPaymentResult {
  payment: Payment;
  redirect_url: string | null;
}

export interface OrderPaymentBadge {
  order_id: string;
  state: OrderPaymentState;
  due: Money;
  method: PaymentMethod | null;
}

export interface PaymentConfig {
  bkash_available: boolean;
  cod_enabled: boolean;
  bkash_mode: "sandbox" | "production" | null;
  bkash_mock_mode?: boolean
}

export interface CodTask {
  order_id: string;
  collection_id: string;
  payment_id: string;
  status: CollectionStatus;
  amount_expected: Money | null;
  amount_collected: Money | null;
  crop_name: string | null;
  buyer_name: string | null;
  can_collect: boolean;
  locked: boolean;
  attempts_left: number;
  collected_at: string | null;
  reconciled_at: string | null;
  remittance_due: Money | null;
  failure_reason: string | null;
}

export interface Wallet {
  role: "farmer" | "driver";
  available: Money;
  pending: Money;
  on_hold: Money;
  cash_to_remit: Money;
  withdrawable: Money;
  lifetime_earnings: Money;
  total_withdrawn: Money;
  min_withdrawal: Money;
  withdrawal_fee: Money;
  payout_account_status: AccountStatus | null;
  open_withdrawal: boolean;
}

export interface WalletTransaction {
  entry_id: string;
  kind: string;
  account: "wallet_pending" | "wallet_available" | "payout_hold" | "cash_held";
  /** Positive = money in for the user, negative = money out. */
  amount: Money;
  order_id: string | null;
  crop_name: string | null;
  memo: string | null;
  created_at: string;
}

export type PayoutAccountType = "personal" | "agent" | "merchant";

export interface PayoutAccount {
  provider: "bkash";
  account_number_masked: string;
  holder_name: string;
  account_type: PayoutAccountType;
  status: AccountStatus;
  rejection_reason: string | null;
  verified_at: string | null;
}

export interface PayoutAccountInput {
  account_number: string;
  holder_name: string;
  account_type: PayoutAccountType;
}

export interface Withdrawal {
  payout_id: string;
  amount: Money;
  fee: Money;
  net_amount: Money;
  method: "manual_bkash";
  account_number_masked: string;
  status: PayoutStatus;
  reference: string | null;
  admin_note: string | null;
  created_at: string;
  decided_at: string | null;
  completed_at: string | null;
}

// --- admin -------------------------------------------------------------------

export interface FinanceSettings {
  settings_id: string;
  farmer_commission_pct: Money;
  driver_commission_pct: Money;
  buyer_platform_fee_pct: Money;
  buyer_platform_fee_fixed: Money;
  cod_fee: Money;
  cod_max_amount: Money | null;
  min_withdrawal: Money;
  withdrawal_fee: Money;
  bkash_enabled: boolean;
  cod_enabled: boolean;
  note: string | null;
  created_at: string;
  bkash_configured: boolean;
  bkash_unavailable_reason: string | null;
  bkash_mode: string | null;
}

export interface FinanceSettingsInput {
  farmer_commission_pct: string;
  driver_commission_pct: string;
  buyer_platform_fee_pct: string;
  buyer_platform_fee_fixed: string;
  cod_fee: string;
  cod_max_amount: string | null;
  min_withdrawal: string;
  withdrawal_fee: string;
  bkash_enabled: boolean;
  cod_enabled: boolean;
  note: string;
}

export interface LedgerCheck {
  balanced: boolean;
  total: Money;
  unbalanced_journals: number;
}

export interface FinanceOverview {
  platform_cash: Money;
  escrow: Money;
  revenue: Money;
  wallets_pending: Money;
  wallets_available: Money;
  payouts_on_hold: Money;
  cash_with_collectors: Money;
  payments_today: number;
  paid_today: Money;
  counts: Record<string, number>;
  ledger: LedgerCheck;
  bkash_configured: boolean;
  bkash_unavailable_reason: string | null;
}

export interface AdminPayment extends Payment {
  buyer_name: string | null;
  farmer_name: string | null;
  crop_name: string | null;
  provider_payment_id: string | null;
  provider_status: string | null;
}

export interface AdminPaymentDetail extends AdminPayment {
  events: Record<string, unknown>[];
  refunds: Refund[];
  cod: CodInfo | null;
}

export interface AdminRefund extends Refund {
  buyer_name: string | null;
  payment_method: PaymentMethod;
  payment_amount: Money;
}

export interface AdminPayout extends Withdrawal {
  user_id: string;
  user_name: string | null;
  user_role: string;
  account_number: string;
  holder_name: string;
}

export interface AdminPayoutAccount {
  user_id: string;
  user_name: string | null;
  user_role: string;
  user_phone: string | null;
  account_number: string;
  holder_name: string;
  account_type: string;
  status: AccountStatus;
  rejection_reason: string | null;
  updated_at: string;
}

export interface AdminCod {
  collection_id: string;
  order_id: string;
  payment_id: string;
  status: CollectionStatus;
  collector_id: string | null;
  collector_name: string | null;
  collector_role: string | null;
  amount_expected: Money | null;
  amount_collected: Money | null;
  remittance_due: Money | null;
  remitted_amount: Money | null;
  remittance_reference: string | null;
  locked: boolean;
  code_attempts: number;
  collected_at: string | null;
  reconciled_at: string | null;
  failure_reason: string | null;
  created_at: string;
}

export interface AuditEntry {
  audit_id: string;
  actor_name: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  detail: Record<string, unknown>;
  created_at: string;
}

export interface ReconcileResult {
  checked: number;
  paid: number;
  failed: number;
  expired: number;
  still_pending: number;
}

export interface RefundSplit {
  product_amount: string;
  delivery_amount: string;
  fee_amount: string;
  note?: string | null;
}
