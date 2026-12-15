// The admin finance console's lists and actions. Every action goes to the backend, which
// checks the admin role, the record's state and the amounts again; the page only asks.
import { useState } from "react";
import { Search, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Fact, StatusPill, Taka } from "../payments/PaymentBits";
import { ActionDialog, type ActionField } from "./ActionDialog";
import { Filters, Muted, PagedList, Row } from "./FinanceKit";
import { usePagedList } from "../../hooks/use-paged-list";
import { useApiResource } from "../../hooks/use-api-resource";
import { fieldClass } from "../../lib/buyer";
import { financeAdminApi } from "../../lib/payment-api";
import {
  PAYMENT_METHOD_LABEL,
  accountStatusInfo,
  collectionStatusInfo,
  formatDateTime,
  paymentStatusInfo,
  payoutStatusInfo,
  refundStatusInfo,
} from "../../lib/payment-format";
import type { AdminCod, AdminPayment, AdminPayout, AdminPayoutAccount, AdminRefund } from "../../lib/payment-types";

type Dialog = {
  title: string;
  description?: string;
  fields?: ActionField[];
  submitLabel: string;
  destructive?: boolean;
  run: (values: Record<string, string>) => Promise<unknown>;
  done: string;
};

/** One dialog slot per section: open it with what to ask and what to call. */
function useActionDialog(onDone: () => void) {
  const { t } = useLanguage();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const element = (
    <ActionDialog
      open={dialog !== null}
      title={dialog?.title ?? ""}
      description={dialog?.description ? t(dialog.description) : undefined}
      fields={dialog?.fields}
      submitLabel={dialog?.submitLabel ?? "Confirm"}
      destructive={dialog?.destructive}
      onClose={() => setDialog(null)}
      onSubmit={async (values) => {
        if (!dialog) return;
        await dialog.run(values);
        toast.success(t(dialog.done));
        setDialog(null);
        onDone();
      }}
    />
  );
  return { open: setDialog, element };
}

const reasonField: ActionField = { name: "reason", label: "Reason", kind: "textarea", min: 3 };

// ---------------------------------------------------------------------------
// payments
// ---------------------------------------------------------------------------
const PAYMENT_FILTERS = [
  { value: null, label: "All" },
  { value: "paid", label: "Paid" },
  { value: "verifying", label: "Checking with bKash" },
  { value: "initiated", label: "Waiting for bKash" },
  { value: "failed", label: "Payment failed" },
  { value: "cod_pending", label: "Cash on delivery" },
  { value: "cash_collected", label: "Cash collected" },
] as const;

export function PaymentsSection() {
  const { t } = useLanguage();
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [method, setMethod] = useState<string | null>(null);
  const list = usePagedList<AdminPayment>(
    `payments:${method ?? ""}:${query}`,
    (f, signal) => financeAdminApi.payments({ ...f, method: method ?? undefined, q: query || undefined }, signal),
    null,
  );
  const [detail, setDetail] = useState<string | null>(null);
  const { open, element } = useActionDialog(list.resource.refresh);

  return (
    <>
    <PagedList
      resource={list.resource}
      onPage={list.setPage}
      empty="No payments match."
      filters={
        <div className="space-y-3">
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              setQuery(q.trim());
              list.setPage(1);
            }}
          >
            <input
              aria-label={t("Search by transaction ID, payment ID or name")}
              placeholder={t("Transaction ID, payment ID or name")}
              className={`${fieldClass} mt-0 max-w-md`}
              value={q}
              maxLength={100}
              onChange={(e) => setQ(e.target.value)}
            />
            <Button type="submit" variant="outline">
              <Search />
              {t("Search")}
            </Button>
          </form>
          <Filters options={PAYMENT_FILTERS} value={list.status} onChange={list.setStatus} />
          <Filters
            options={[
              { value: null, label: "Any method" },
              { value: "bkash", label: "bKash" },
              { value: "cod", label: "Cash on delivery" },
            ]}
            value={method}
            onChange={(m) => {
              setMethod(m);
              list.setPage(1);
            }}
          />
        </div>
      }
    >
      {(items) => (
        <ul className="space-y-3">
          {items.map((p) => (
            <Row
              key={p.payment_id}
              title={
                <>
                  {p.crop_name ? t(p.crop_name) : t("Order")} <Muted>· {p.buyer_name ?? "—"} → {p.farmer_name ?? "—"}</Muted>
                </>
              }
              status={<StatusPill info={paymentStatusInfo(p.status)} />}
              facts={
                <>
                  <Fact label="Amount">
                    <Taka value={p.amount} />
                  </Fact>
                  <Fact label="Method">{t(PAYMENT_METHOD_LABEL[p.method] ?? p.method)}</Fact>
                  <Fact label="bKash transaction ID">
                    <span className="font-mono">{p.provider_trx_id ?? "—"}</span>
                  </Fact>
                  <Fact label="Created">{t(formatDateTime(p.created_at))}</Fact>
                </>
              }
              actions={
                <>
                  <Button size="sm" variant="outline" onClick={() => setDetail(detail === p.payment_id ? null : p.payment_id)}>
                    {t(detail === p.payment_id ? "Hide details" : "Details")}
                  </Button>
                  {(p.status === "paid" || p.status === "cash_collected") && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        open({
                          title: "Refund this order",
                          description:
                            "Split the refund into crop price, delivery fee and platform fees. The server caps it at what is still refundable and adjusts the farmer's and driver's earnings when needed.",
                          fields: [
                            { name: "product_amount", label: "Crop price (৳)", kind: "amount", optional: true },
                            { name: "delivery_amount", label: "Delivery fee (৳)", kind: "amount", optional: true },
                            { name: "fee_amount", label: "Platform fees (৳)", kind: "amount", optional: true },
                            reasonField,
                          ],
                          submitLabel: "Create refund",
                          run: (v) =>
                            financeAdminApi.createRefund(p.order_id, {
                              product_amount: v.product_amount,
                              delivery_amount: v.delivery_amount,
                              fee_amount: v.fee_amount,
                              reason: v.reason,
                            }),
                          done: "Refund created. Process it from the Refunds tab.",
                        })
                      }
                    >
                      <Undo2 />
                      {t("Refund")}
                    </Button>
                  )}
                </>
              }
            >
              {detail === p.payment_id && <PaymentDetail paymentId={p.payment_id} />}
            </Row>
          ))}
        </ul>
      )}
    </PagedList>
    {element}
    </>
  );
}

function PaymentDetail({ paymentId }: { paymentId: string }) {
  const { t } = useLanguage();
  const resource = useApiResource(paymentId, (signal) => financeAdminApi.payment(paymentId, signal));
  if (resource.state.status === "loading") return <p className="mt-3 text-sm text-muted-foreground">{t("Loading…")}</p>;
  if (resource.state.status === "error") return <p className="mt-3 text-sm text-destructive">{t(resource.state.error.message)}</p>;
  const d = resource.state.data;
  return (
    <div className="mt-3 space-y-3 rounded-lg bg-muted/50 p-3 text-sm">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Fact label="Payment ID">
          <span className="font-mono text-xs">{d.payment_id}</span>
        </Fact>
        <Fact label="Order ID">
          <span className="font-mono text-xs">{d.order_id}</span>
        </Fact>
        <Fact label="bKash payment ID">
          <span className="font-mono text-xs">{d.provider_payment_id ?? "—"}</span>
        </Fact>
        <Fact label="Paid from">{d.payer_account ?? "—"}</Fact>
        <Fact label="Crop price">
          <Taka value={d.breakdown.subtotal} />
        </Fact>
        <Fact label="Delivery fee">
          <Taka value={d.breakdown.delivery_fee} />
        </Fact>
        <Fact label="Platform fee">
          <Taka value={d.breakdown.platform_fee} />
        </Fact>
        <Fact label="Cash on delivery fee">
          <Taka value={d.breakdown.cod_fee} />
        </Fact>
      </dl>
      {d.failure_reason && <p className="text-destructive">{d.failure_reason}</p>}
      <div>
        <p className="font-medium">{t("Events")}</p>
        <ol className="mt-1 space-y-1 text-xs text-muted-foreground">
          {d.events.map((e, i) => (
            <li key={i}>
              {t(formatDateTime(String(e.created_at ?? "")))} · {String(e.kind ?? "")}
              {e.from_status || e.to_status ? ` (${String(e.from_status ?? "—")} → ${String(e.to_status ?? "—")})` : ""}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// refunds
// ---------------------------------------------------------------------------
const REFUND_FILTERS = [
  { value: "requested", label: "Requested" },
  { value: "approved", label: "Approved" },
  { value: "processing", label: "Processing" },
  { value: "failed", label: "Failed" },
  { value: "completed", label: "Completed" },
  { value: "rejected", label: "Rejected" },
  { value: null, label: "All" },
] as const;

export function RefundsSection() {
  const { t } = useLanguage();
  const list = usePagedList<AdminRefund>("refunds", (f, signal) => financeAdminApi.refunds(f, signal), "requested");
  const { open, element } = useActionDialog(list.resource.refresh);

  const approve = (r: AdminRefund) =>
    open({
      title: "Approve refund",
      description: "Set how much goes back for each part. The server caps the total at what is still refundable.",
      fields: [
        { name: "product_amount", label: "Crop price (৳)", kind: "amount", initial: r.product_amount, optional: true },
        { name: "delivery_amount", label: "Delivery fee (৳)", kind: "amount", initial: r.delivery_amount, optional: true },
        { name: "fee_amount", label: "Platform fees (৳)", kind: "amount", initial: r.fee_amount, optional: true },
        { name: "note", label: "Note", kind: "textarea", optional: true },
      ],
      submitLabel: "Approve",
      run: (v) =>
        financeAdminApi.approveRefund(r.refund_id, {
          product_amount: v.product_amount,
          delivery_amount: v.delivery_amount,
          fee_amount: v.fee_amount,
          note: v.note || null,
        }),
      done: "Refund approved.",
    });

  const process = (r: AdminRefund) =>
    r.method === "cash"
      ? open({
          title: "Record cash refund",
          description: "Give the money back to the buyer (bKash Send Money or cash), then record the reference here.",
          fields: [
            { name: "reference", label: "Reference", min: 3 },
            { name: "note", label: "Note", kind: "textarea", optional: true },
          ],
          submitLabel: "Mark refunded",
          run: (v) => financeAdminApi.processRefund(r.refund_id, { reference: v.reference, note: v.note || null }),
          done: "Refund recorded.",
        })
      : open({
          title: "Refund through bKash",
          description: "Biponi asks bKash to return the money to the buyer's bKash account. This cannot be undone.",
          submitLabel: "Send refund",
          run: () => financeAdminApi.processRefund(r.refund_id),
          done: "Refund sent to bKash.",
        });

  return (
    <>
      <PagedList
        resource={list.resource}
        onPage={list.setPage}
        empty="No refunds here."
        filters={<Filters options={REFUND_FILTERS} value={list.status} onChange={list.setStatus} />}
      >
        {(items) => (
          <ul className="space-y-3">
            {items.map((r) => (
              <Row
                key={r.refund_id}
                title={
                  <>
                    <Taka value={r.amount} /> <Muted>· {r.buyer_name ?? "—"}</Muted>
                  </>
                }
                status={<StatusPill info={refundStatusInfo(r.status)} />}
                facts={
                  <>
                    <Fact label="Method">{t(PAYMENT_METHOD_LABEL[r.method] ?? r.method)}</Fact>
                    <Fact label="Payment">
                      <Taka value={r.payment_amount} /> ({t(PAYMENT_METHOD_LABEL[r.payment_method] ?? r.payment_method)})
                    </Fact>
                    <Fact label="Requested on">{t(formatDateTime(r.created_at))}</Fact>
                    {(r.provider_refund_trx_id || r.reference) && (
                      <Fact label="Reference">
                        <span className="font-mono">{r.provider_refund_trx_id ?? r.reference}</span>
                      </Fact>
                    )}
                  </>
                }
                actions={
                  <>
                    {r.status === "requested" && (
                      <Button size="sm" onClick={() => approve(r)}>
                        {t("Approve")}
                      </Button>
                    )}
                    {(r.status === "approved" || r.status === "processing" || r.status === "failed") && (
                      <Button size="sm" onClick={() => process(r)}>
                        {t(r.method === "cash" ? "Record cash refund" : "Refund through bKash")}
                      </Button>
                    )}
                    {(r.status === "requested" || r.status === "approved") && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          open({
                            title: "Reject refund",
                            fields: [reasonField],
                            submitLabel: "Reject",
                            destructive: true,
                            run: (v) => financeAdminApi.rejectRefund(r.refund_id, v.reason),
                            done: "Refund rejected.",
                          })
                        }
                      >
                        {t("Reject")}
                      </Button>
                    )}
                  </>
                }
              >
                <p className="mt-2 text-sm text-muted-foreground">{r.reason}</p>
                {r.failure_reason && <p className="mt-1 text-sm text-destructive">{r.failure_reason}</p>}
              </Row>
            ))}
          </ul>
        )}
      </PagedList>
      {element}
    </>
  );
}

// ---------------------------------------------------------------------------
// payouts
// ---------------------------------------------------------------------------
const PAYOUT_FILTERS = [
  { value: "requested", label: "Requested" },
  { value: "approved", label: "Approved" },
  { value: "completed", label: "Sent" },
  { value: "failed", label: "Failed" },
  { value: "rejected", label: "Rejected" },
  { value: null, label: "All" },
] as const;

export function PayoutsSection() {
  const { t } = useLanguage();
  const list = usePagedList<AdminPayout>("payouts", (f, signal) => financeAdminApi.payouts(f, signal), "requested");
  const { open, element } = useActionDialog(list.resource.refresh);
  return (
    <>
      <p className="mb-3 rounded-md bg-secondary/60 p-3 text-sm text-secondary-foreground">
        {t("Withdrawals are sent by hand: send the net amount from Biponi's bKash account to the number shown, then record the bKash transaction ID. Biponi does not move money automatically.")}
      </p>
      <PagedList
        resource={list.resource}
        onPage={list.setPage}
        empty="No withdrawals here."
        filters={<Filters options={PAYOUT_FILTERS} value={list.status} onChange={list.setStatus} />}
      >
        {(items) => (
          <ul className="space-y-3">
            {items.map((w) => (
              <Row
                key={w.payout_id}
                title={
                  <>
                    {w.user_name ?? "—"} <Muted>· {t(w.user_role === "driver" ? "Driver" : "Farmer")}</Muted>
                  </>
                }
                status={<StatusPill info={payoutStatusInfo(w.status)} />}
                facts={
                  <>
                    <Fact label="Send">
                      <Taka value={w.net_amount} />
                    </Fact>
                    <Fact label="bKash number">
                      <span className="font-mono">{w.account_number}</span>
                    </Fact>
                    <Fact label="Account holder">{w.holder_name}</Fact>
                    <Fact label="Requested on">{t(formatDateTime(w.created_at))}</Fact>
                    <Fact label="Amount">
                      <Taka value={w.amount} />
                    </Fact>
                    <Fact label="Fee">
                      <Taka value={w.fee} />
                    </Fact>
                    {w.reference && (
                      <Fact label="bKash reference">
                        <span className="font-mono">{w.reference}</span>
                      </Fact>
                    )}
                  </>
                }
                actions={
                  <>
                    {w.status === "requested" && (
                      <Button
                        size="sm"
                        onClick={() =>
                          open({
                            title: "Approve withdrawal",
                            fields: [{ name: "note", label: "Note", kind: "textarea", optional: true }],
                            submitLabel: "Approve",
                            run: (v) => financeAdminApi.approvePayout(w.payout_id, v.note),
                            done: "Withdrawal approved.",
                          })
                        }
                      >
                        {t("Approve")}
                      </Button>
                    )}
                    {w.status === "approved" && (
                      <Button
                        size="sm"
                        onClick={() =>
                          open({
                            title: "Record transfer",
                            description: "Only record it after the money has left Biponi's bKash account.",
                            fields: [
                              { name: "reference", label: "bKash transaction ID", min: 3 },
                              { name: "note", label: "Note", kind: "textarea", optional: true },
                            ],
                            submitLabel: "Mark as sent",
                            run: (v) => financeAdminApi.completePayout(w.payout_id, v.reference, v.note),
                            done: "Withdrawal marked as sent.",
                          })
                        }
                      >
                        {t("Mark as sent")}
                      </Button>
                    )}
                    {w.status === "requested" && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          open({
                            title: "Reject withdrawal",
                            description: "The money goes back to the user's wallet.",
                            fields: [reasonField],
                            submitLabel: "Reject",
                            destructive: true,
                            run: (v) => financeAdminApi.rejectPayout(w.payout_id, v.reason),
                            done: "Withdrawal rejected.",
                          })
                        }
                      >
                        {t("Reject")}
                      </Button>
                    )}
                    {w.status === "approved" && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          open({
                            title: "Transfer failed",
                            description: "The money goes back to the user's wallet.",
                            fields: [reasonField],
                            submitLabel: "Mark as failed",
                            destructive: true,
                            run: (v) => financeAdminApi.failPayout(w.payout_id, v.reason),
                            done: "Withdrawal marked as failed.",
                          })
                        }
                      >
                        {t("Transfer failed")}
                      </Button>
                    )}
                  </>
                }
              />
            ))}
          </ul>
        )}
      </PagedList>
      {element}
    </>
  );
}

// ---------------------------------------------------------------------------
// payout accounts
// ---------------------------------------------------------------------------
const ACCOUNT_FILTERS = [
  { value: "unverified", label: "Waiting for verification" },
  { value: "verified", label: "Verified" },
  { value: "rejected", label: "Rejected" },
  { value: null, label: "All" },
] as const;

export function AccountsSection() {
  const { t } = useLanguage();
  const list = usePagedList<AdminPayoutAccount>("accounts", (f, signal) => financeAdminApi.payoutAccounts(f, signal), "unverified");
  const { open, element } = useActionDialog(list.resource.refresh);
  return (
    <>
      <PagedList
        resource={list.resource}
        onPage={list.setPage}
        empty="No bKash numbers here."
        filters={<Filters options={ACCOUNT_FILTERS} value={list.status} onChange={list.setStatus} />}
      >
        {(items) => (
          <ul className="space-y-3">
            {items.map((a) => (
              <Row
                key={a.user_id}
                title={
                  <>
                    {a.user_name ?? "—"} <Muted>· {t(a.user_role === "driver" ? "Driver" : "Farmer")}</Muted>
                  </>
                }
                status={<StatusPill info={accountStatusInfo(a.status)} />}
                facts={
                  <>
                    <Fact label="bKash number">
                      <span className="font-mono">{a.account_number}</span>
                    </Fact>
                    <Fact label="Account holder">{a.holder_name}</Fact>
                    <Fact label="Registered phone">{a.user_phone ?? "—"}</Fact>
                    <Fact label="Updated">{t(formatDateTime(a.updated_at))}</Fact>
                  </>
                }
                actions={
                  <>
                      {a.status !== "verified" && (
                        <Button
                          size="sm"
                          onClick={() =>
                            open({
                              title: "Verify bKash number",
                              description: "Check that the number belongs to this person (for example, it matches their registered phone or you called them).",
                              submitLabel: "Verify",
                              run: () => financeAdminApi.verifyAccount(a.user_id),
                              done: "bKash number verified.",
                            })
                          }
                        >
                          {t("Verify")}
                        </Button>
                      )}
                      {a.status !== "rejected" && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            open({
                              title: "Reject bKash number",
                              fields: [reasonField],
                              submitLabel: "Reject",
                              destructive: true,
                              run: (v) => financeAdminApi.rejectAccount(a.user_id, v.reason),
                              done: "bKash number rejected.",
                            })
                          }
                        >
                          {t("Reject")}
                        </Button>
                      )}
                  </>
                }
              >
                {a.rejection_reason && <p className="mt-2 text-sm text-destructive">{a.rejection_reason}</p>}
              </Row>
            ))}
          </ul>
        )}
      </PagedList>
      {element}
    </>
  );
}

// ---------------------------------------------------------------------------
// cash on delivery
// ---------------------------------------------------------------------------
const COD_FILTERS = [
  { value: "collected", label: "To reconcile" },
  { value: "locked", label: "Locked" },
  { value: "pending", label: "Cash to collect" },
  { value: "failed", label: "Not collected" },
  { value: "reconciled", label: "Reconciled" },
  { value: null, label: "All" },
] as const;

export function CodSection() {
  const { t } = useLanguage();
  const list = usePagedList<AdminCod>("cod", (f, signal) => financeAdminApi.cod(f, signal), "collected");
  const { open, element } = useActionDialog(list.resource.refresh);
  return (
    <>
      <PagedList
        resource={list.resource}
        onPage={list.setPage}
        empty="Nothing here."
        filters={<Filters options={COD_FILTERS} value={list.status} onChange={list.setStatus} />}
      >
        {(items) => (
          <ul className="space-y-3">
            {items.map((c) => (
              <Row
                key={c.collection_id}
                title={
                  <>
                    {c.collector_name ?? t("No collector yet")}{" "}
                    {c.collector_role && <Muted>· {t(c.collector_role === "driver" ? "Driver" : "Farmer")}</Muted>}
                  </>
                }
                status={<StatusPill info={collectionStatusInfo(c.locked && c.status === "pending" ? "failed" : c.status)} />}
                facts={
                  <>
                    <Fact label="Amount to collect">
                      <Taka value={c.amount_expected} />
                    </Fact>
                    <Fact label="Collected">{c.amount_collected ? <Taka value={c.amount_collected} /> : "—"}</Fact>
                    <Fact label="To hand over">{c.remittance_due ? <Taka value={c.remittance_due} /> : "—"}</Fact>
                    <Fact label="Wrong codes">{t(String(c.code_attempts))}</Fact>
                    {c.remittance_reference && (
                      <Fact label="Reference">
                        <span className="font-mono">{c.remittance_reference}</span>
                      </Fact>
                    )}
                    {c.collected_at && <Fact label="Collected on">{t(formatDateTime(c.collected_at))}</Fact>}
                  </>
                }
                actions={
                  <>
                    {c.status === "collected" && (
                      <Button
                        size="sm"
                        onClick={() =>
                          open({
                            title: "Reconcile cash",
                            description:
                              "Record the cash the collector handed over (their own share stays with them). Their earnings then become available.",
                            fields: [
                              { name: "remitted_amount", label: "Amount received (৳)", kind: "amount", initial: c.remittance_due ?? "0", optional: true },
                              { name: "reference", label: "Reference", min: 3 },
                            ],
                            submitLabel: "Reconcile",
                            run: (v) => financeAdminApi.reconcileCod(c.collection_id, v.remitted_amount, v.reference),
                            done: "Cash reconciled.",
                          })
                        }
                      >
                        {t("Reconcile")}
                      </Button>
                    )}
                    {c.locked && c.status === "pending" && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          open({
                            title: "Unlock collection",
                            description: "The collector can try the buyer's delivery code again (5 more tries).",
                            submitLabel: "Unlock",
                            run: () => financeAdminApi.unlockCod(c.collection_id),
                            done: "Collection unlocked.",
                          })
                        }
                      >
                        {t("Unlock")}
                      </Button>
                    )}
                  </>
                }
              >
                {c.failure_reason && <p className="mt-2 text-sm text-destructive">{c.failure_reason}</p>}
              </Row>
            ))}
          </ul>
        )}
      </PagedList>
      {element}
    </>
  );
}

// ---------------------------------------------------------------------------
// audit log
// ---------------------------------------------------------------------------
export function AuditSection() {
  const { t } = useLanguage();
  const list = usePagedList("audit", (f, signal) => financeAdminApi.audit(f.page, signal), null);
  return (
    <PagedList resource={list.resource} onPage={list.setPage} empty="No finance actions yet.">
      {(items) => (
        <ul className="divide-y overflow-hidden rounded-xl border bg-card text-sm">
          {items.map((a) => (
            <li key={a.audit_id} className="flex flex-col gap-1 p-3 sm:flex-row sm:items-center sm:justify-between">
              <span>
                <span className="font-medium">{a.actor_name ?? t("System")}</span> · <span className="font-mono text-xs">{a.action}</span>{" "}
                <Muted>
                  {a.target_type}
                  {a.target_id ? ` ${a.target_id.slice(0, 8)}` : ""}
                </Muted>
              </span>
              <span className="text-xs text-muted-foreground">{t(formatDateTime(a.created_at))}</span>
            </li>
          ))}
        </ul>
      )}
    </PagedList>
  );
}

