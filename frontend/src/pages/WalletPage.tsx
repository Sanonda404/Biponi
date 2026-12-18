// /wallet — a farmer's or driver's earnings: balances, history, withdrawals to a verified bKash
// number (sent by a Biponi admin, never automatically), and cash on delivery they hold.
// Every figure is the server's ledger; the page never adds anything up itself.
import { useId, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowDownToLine, Banknote, Clock, Hourglass, Landmark, Loader2, PiggyBank, Wallet as WalletIcon } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "../components/language-context";
import { useAuth } from "../hooks/use-auth";
import { MyBakiContent } from "./BakiPage";
import { TradePageFrame } from "../components/trade/TradePageFrame";
import { ActionError } from "../components/trade/TradeBits";
import { EmptyState, ErrorState, SkeletonRows } from "../components/kit/States";
import { StatTile } from "../components/kit/StatTile";
import { TabPanel, UnderlineTabs } from "../components/kit/UnderlineTabs";
import { Fact, Pager, Panel, StatusPill, Taka } from "../components/payments/PaymentBits";
import { Button } from "../components/ui/button";
import { useApiResource } from "../hooks/use-api-resource";
import { useLiveResource } from "../hooks/use-live-resource";
import { ApiError } from "../lib/api";
import { fieldClass } from "../lib/buyer";
import { newIdempotencyKey, walletApi } from "../lib/payment-api";
import {
  ACCOUNT_LABEL,
  accountStatusInfo,
  collectionStatusInfo,
  formatDateTime,
  isPositive,
  normaliseBkashNumber,
  payoutStatusInfo,
  transactionLabel,
  validateWithdrawal,
} from "../lib/payment-format";
import type { PayoutAccount, PayoutAccountType, Wallet } from "../lib/payment-types";

type Tab = "history" | "withdrawals" | "cod" | "baki" | "account";
// Farmers also see what buyers still owe them (baki); drivers have no baki.
const FARMER_TABS: readonly Tab[] = ["history", "withdrawals", "cod", "baki", "account"];
const DRIVER_TABS: readonly Tab[] = ["history", "withdrawals", "cod", "account"];
const TAB_LABELS: Record<Tab, string> = {
  history: "Transaction history",
  withdrawals: "Withdrawals",
  cod: "Cash on delivery",
  baki: "Outstanding payments (Baki)",
  account: "Payment methods",
};

export function WalletPage() {
  const { t } = useLanguage();
  const { state: auth } = useAuth();
  const isFarmer = auth.status === "authenticated" && auth.user.role === "farmer";
  const TABS = isFarmer ? FARMER_TABS : DRIVER_TABS;
  const wallet = useLiveResource("wallet", (signal) => walletApi.wallet(signal), { pollMs: 60_000 });
  const [params, setParams] = useSearchParams();
  const tab = (TABS as readonly string[]).includes(params.get("tab") ?? "") ? (params.get("tab") as Tab) : "history";
  // Bumped after a withdrawal or account change so the lists below load again.
  const [version, setVersion] = useState(0);
  const changed = () => {
    wallet.refresh();
    setVersion((v) => v + 1);
  };

  let top;
  if (wallet.state.status === "loading") top = <SkeletonRows rows={2} />;
  else if (wallet.state.status === "error") {
    const err = wallet.state.error;
    top =
      err instanceof ApiError && err.status === 503 ? (
        <EmptyState icon={<WalletIcon />} title="The wallet is not switched on yet" body="Biponi has not switched payments on. Please try again later." />
      ) : (
        <ErrorState message={err.message || "Could not load your wallet."} onRetry={wallet.reload} />
      );
  } else top = <Overview wallet={wallet.state.data} onChanged={changed} onAccount={() => setParams({ tab: "account" })} />;

  return (
    <TradePageFrame
      title="My Wallet"
      description={isFarmer
        ? "Your earnings, withdrawals, cash on delivery and what buyers still owe you, in one place."
        : "Your earnings from Biponi orders and deliveries, and your withdrawals."}
    >
      <div className="space-y-6">
        {top}
        {wallet.state.status === "success" && <MoneyStates farmer={isFarmer} />}
        {wallet.state.status === "success" && (
          <div>
            <UnderlineTabs
              label={t("Wallet sections")}
              idPrefix="wallet"
              value={tab}
              onChange={(next) => setParams({ tab: next }, { replace: true })}
              items={TABS.map((value) => ({ value, label: t(TAB_LABELS[value]) }))}
            />
            <TabPanel idPrefix="wallet" value={tab} className="pt-4">
              {tab === "history" && <History key={version} />}
              {tab === "withdrawals" && <Withdrawals key={version} onChanged={changed} />}
              {tab === "cod" && <CodList key={version} />}
              {tab === "baki" && isFarmer && <MyBakiContent key={version} />}
              {tab === "account" && <AccountForm key={version} onChanged={changed} />}
            </TabPanel>
          </div>
        )}
      </div>
    </TradePageFrame>
  );
}

/** What each figure means: money owed to the farmer, money held for Biponi, money waiting and
 * money free to withdraw are different things and are never added into one balance. */
function MoneyStates({ farmer }: { farmer: boolean }) {
  const { t } = useLanguage();
  const rows: [string, string][] = [
    ["Available to withdraw", "Yours now: you can send it to your bKash number."],
    ["Pending", "Earned on orders that are not settled yet; it becomes available after settlement."],
    ["On hold", "Part of a withdrawal that Biponi is sending to you."],
    ["Cash to hand over", "Cash on delivery you collected for Biponi. It is not your earnings until it is settled."],
  ];
  if (farmer) rows.push(["Outstanding payments (Baki)", "What buyers still owe you under the payment terms you agreed. It is not in your wallet until they pay."]);
  return (
    <details className="group rounded-xl border bg-card px-4 py-3 text-sm">
      <summary className="cursor-pointer select-none font-semibold text-foreground">{t("What these amounts mean")}</summary>
      <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-2">
        {rows.map(([term, meaning]) => (
          <div key={term}>
            <dt className="font-medium">{t(term)}</dt>
            <dd className="text-muted-foreground">{t(meaning)}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

function Overview({ wallet, onChanged, onAccount }: { wallet: Wallet; onChanged: () => void; onAccount: () => void }) {
  const { t } = useLanguage();
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatTile
          className="col-span-2 sm:col-span-1"
          label={t("Available to withdraw")}
          value={<Taka value={wallet.withdrawable} />}
          icon={<PiggyBank />}
          tone="primary"
        />
        <StatTile
          label={t("Pending")}
          value={<Taka value={wallet.pending} />}
          icon={<Hourglass />}
          hint={t("Waits until cash on delivery is settled")}
        />
        <StatTile label={t("On hold")} value={<Taka value={wallet.on_hold} />} icon={<Clock />} hint={t("Withdrawals in progress")} />
        <StatTile label={t("Total earned")} value={<Taka value={wallet.lifetime_earnings} />} icon={<WalletIcon />} />
        <StatTile label={t("Total withdrawn")} value={<Taka value={wallet.total_withdrawn} />} icon={<ArrowDownToLine />} />
        {isPositive(wallet.cash_to_remit) && (
          <StatTile
            label={t("Cash to hand over")}
            value={<Taka value={wallet.cash_to_remit} />}
            icon={<Banknote />}
            tone="warning"
            hint={t("Cash on delivery you collected for Biponi")}
          />
        )}
      </div>
      <WithdrawForm wallet={wallet} onDone={onChanged} onAccount={onAccount} />
    </div>
  );
}

function WithdrawForm({ wallet, onDone, onAccount }: { wallet: Wallet; onDone: () => void; onAccount: () => void }) {
  const { t } = useLanguage();
  const id = useId();
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = useRef<string | null>(null);
  const accountReady = wallet.payout_account_status === "verified";

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const checked = validateWithdrawal(amount, wallet);
    if (!checked.ok) return setError(checked.message);
    setBusy(true);
    setError(null);
    key.current ??= newIdempotencyKey();
    try {
      await walletApi.requestWithdrawal(checked.value, key.current);
      key.current = null;
      setAmount("");
      toast.success(t("Withdrawal requested. A Biponi admin sends it to your bKash number."));
      onDone();
    } catch (err) {
      if (err instanceof ApiError && err.status > 0) key.current = null;
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title={t("Withdraw")} description={t("Money is sent to your verified bKash number by a Biponi admin, usually within 2 working days.")}>
      {!accountReady ? (
        <div className="space-y-3 text-sm">
          <p className="text-muted-foreground">
            {wallet.payout_account_status === "unverified"
              ? t("Your bKash number is waiting for verification by Biponi.")
              : wallet.payout_account_status === "rejected"
                ? t("Your bKash number was not accepted. Please check it and save it again.")
                : t("Add the bKash number you want your money sent to.")}
          </p>
          <Button variant="outline" onClick={onAccount}>
            <Landmark />
            {t(wallet.payout_account_status ? "Check bKash number" : "Add bKash number")}
          </Button>
        </div>
      ) : wallet.open_withdrawal ? (
        <p className="text-sm text-muted-foreground">{t("You already have a withdrawal in progress. You can request another once it is finished.")}</p>
      ) : (
        <form onSubmit={submit} className="space-y-3" noValidate>
          <div>
            <label htmlFor={`${id}-amount`} className="text-sm font-medium">
              {t("Amount (৳)")}
            </label>
            <div className="mt-1 flex gap-2">
              <input
                id={`${id}-amount`}
                inputMode="decimal"
                autoComplete="off"
                className={`${fieldClass} mt-0`}
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setError(null);
                }}
              />
              <Button type="button" variant="outline" onClick={() => setAmount(String(Number(wallet.withdrawable)))}>
                {t("All")}
              </Button>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("Minimum")} <Taka value={wallet.min_withdrawal} />
              {isPositive(wallet.withdrawal_fee) && (
                <>
                  {" · "}
                  {t("Fee")} <Taka value={wallet.withdrawal_fee} />
                </>
              )}
            </p>
          </div>
          <ActionError message={error} />
          <Button type="submit" disabled={busy || !isPositive(wallet.withdrawable)}>
            {busy && <Loader2 className="animate-spin" />}
            {t("Request withdrawal")}
          </Button>
        </form>
      )}
    </Panel>
  );
}

function History() {
  const { t } = useLanguage();
  const [page, setPage] = useState(1);
  const resource = useApiResource(`tx-${page}`, (signal) => walletApi.transactions(page, signal));
  if (resource.state.status === "loading") return <SkeletonRows rows={4} />;
  if (resource.state.status === "error")
    return <ErrorState message={resource.state.error.message || "Could not load your history."} onRetry={resource.reload} />;
  const data = resource.state.data;
  if (data.items.length === 0)
    return <EmptyState icon={<WalletIcon />} title="No earnings yet" body="Your share of each delivered order shows here." />;
  return (
    <div className="space-y-3">
      <ul className="divide-y overflow-hidden rounded-xl border bg-card">
        {data.items.map((tx) => {
          const amount = Number(tx.amount);
          return (
            <li key={tx.entry_id} className="flex items-center justify-between gap-3 p-4">
              <div className="min-w-0">
                <p className="font-medium">{t(transactionLabel(tx))}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {tx.crop_name ? `${t(tx.crop_name)} · ` : ""}
                  {t(ACCOUNT_LABEL[tx.account])} · {t(formatDateTime(tx.created_at))}
                </p>
                {tx.order_id && (
                  <Link to={`/orders/${encodeURIComponent(tx.order_id)}`} className="text-xs font-medium text-primary hover:underline">
                    {t("Open order")}
                  </Link>
                )}
              </div>
              <Taka value={amount} signed className={amount >= 0 ? "font-semibold text-primary" : "font-semibold"} />
            </li>
          );
        })}
      </ul>
      <Pager page={data.page} pages={data.pages} onPage={setPage} />
    </div>
  );
}

function Withdrawals({ onChanged }: { onChanged: () => void }) {
  const { t } = useLanguage();
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState<string | null>(null);
  const resource = useApiResource(`wd-${page}`, (signal) => walletApi.withdrawals(page, signal));
  if (resource.state.status === "loading") return <SkeletonRows rows={3} />;
  if (resource.state.status === "error")
    return <ErrorState message={resource.state.error.message || "Could not load your withdrawals."} onRetry={resource.reload} />;
  const data = resource.state.data;
  if (data.items.length === 0) return <EmptyState icon={<ArrowDownToLine />} title="No withdrawals yet" />;

  async function cancel(payoutId: string) {
    setBusy(payoutId);
    try {
      await walletApi.cancelWithdrawal(payoutId);
      toast.success(t("Withdrawal cancelled. The money is back in your wallet."));
      onChanged();
    } catch (err) {
      toast.error(t(err instanceof Error ? err.message : "Something went wrong. Please try again."));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3">
      <ul className="space-y-3">
        {data.items.map((w) => (
          <li key={w.payout_id} className="rounded-xl border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Taka value={w.amount} className="font-display text-lg font-semibold" />
              <StatusPill info={payoutStatusInfo(w.status)} />
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Fact label="You receive">
                <Taka value={w.net_amount} />
              </Fact>
              <Fact label="To">{w.account_number_masked}</Fact>
              <Fact label="Requested on">{t(formatDateTime(w.created_at))}</Fact>
              {w.reference && (
                <Fact label="bKash reference">
                  <span className="font-mono">{w.reference}</span>
                </Fact>
              )}
            </dl>
            {w.admin_note && <p className="mt-2 text-sm text-muted-foreground">{w.admin_note}</p>}
            {w.status === "requested" && (
              <Button variant="outline" size="sm" className="mt-3" disabled={busy === w.payout_id} onClick={() => cancel(w.payout_id)}>
                {busy === w.payout_id && <Loader2 className="animate-spin" />}
                {t("Cancel request")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <Pager page={data.page} pages={data.pages} onPage={setPage} />
    </div>
  );
}

function CodList() {
  const { t } = useLanguage();
  const [page, setPage] = useState(1);
  const resource = useApiResource(`cod-${page}`, (signal) => walletApi.cod(page, signal));
  if (resource.state.status === "loading") return <SkeletonRows rows={3} />;
  if (resource.state.status === "error")
    return <ErrorState message={resource.state.error.message || "Could not load cash on delivery."} onRetry={resource.reload} />;
  const data = resource.state.data;
  if (data.items.length === 0)
    return <EmptyState icon={<Banknote />} title="No cash on delivery" body="Orders where you collect cash from the buyer show here." />;
  return (
    <div className="space-y-3">
      <ul className="space-y-3">
        {data.items.map((c) => (
          <li key={c.collection_id} className="rounded-xl border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold">
                {c.crop_name ? t(c.crop_name) : t("Order")}
                {c.buyer_name && <span className="font-normal text-muted-foreground"> · {c.buyer_name}</span>}
              </p>
              <StatusPill info={collectionStatusInfo(c.locked && c.status === "pending" ? "failed" : c.status)} />
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Fact label="Amount to collect">
                <Taka value={c.amount_expected} />
              </Fact>
              {c.amount_collected && (
                <Fact label="Collected">
                  <Taka value={c.amount_collected} />
                </Fact>
              )}
              {c.remittance_due && c.status === "collected" && (
                <Fact label="Hand over to Biponi">
                  <Taka value={c.remittance_due} />
                </Fact>
              )}
              {c.collected_at && <Fact label="Collected on">{t(formatDateTime(c.collected_at))}</Fact>}
            </dl>
            {c.status === "pending" && (
              <Link to={`/orders/${encodeURIComponent(c.order_id)}`} className="mt-2 inline-block text-sm font-medium text-primary hover:underline">
                {t("Open order")}
              </Link>
            )}
          </li>
        ))}
      </ul>
      <Pager page={data.page} pages={data.pages} onPage={setPage} />
    </div>
  );
}

function AccountForm({ onChanged }: { onChanged: () => void }) {
  const resource = useApiResource("payout-account", (signal) => walletApi.payoutAccount(signal));
  if (resource.state.status === "loading") return <SkeletonRows rows={1} />;
  if (resource.state.status === "error")
    return <ErrorState message={resource.state.error.message || "Could not load your bKash number."} onRetry={resource.reload} />;
  return <AccountEditor account={resource.state.data} onChanged={onChanged} />;
}

function AccountEditor({ account, onChanged }: { account: PayoutAccount | null; onChanged: () => void }) {
  const { t } = useLanguage();
  const id = useId();
  const [editing, setEditing] = useState(account === null);
  const [number, setNumber] = useState("");
  const [holder, setHolder] = useState(account?.holder_name ?? "");
  const [type, setType] = useState<PayoutAccountType>(account?.account_type ?? "personal");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const normalised = normaliseBkashNumber(number);
    if (!normalised) return setError("Enter a valid Bangladeshi bKash number (01XXXXXXXXX).");
    if (holder.trim().length < 2) return setError("Enter the account holder's name.");
    setBusy(true);
    setError(null);
    try {
      await walletApi.setPayoutAccount({ account_number: normalised, holder_name: holder.trim(), account_type: type });
      toast.success(t("bKash number saved. Biponi will verify it before your first withdrawal."));
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel
      title={t("bKash number for withdrawals")}
      action={account ? <StatusPill info={accountStatusInfo(account.status)} /> : undefined}
      className="max-w-xl"
    >
      {account && !editing ? (
        <div className="space-y-3">
          <dl className="grid grid-cols-2 gap-3">
            <Fact label="Number">{account.account_number_masked}</Fact>
            <Fact label="Account holder">{account.holder_name}</Fact>
            <Fact label="Account type">{t(account.account_type === "personal" ? "Personal" : account.account_type === "agent" ? "Agent" : "Merchant")}</Fact>
            {account.verified_at && <Fact label="Verified on">{t(formatDateTime(account.verified_at))}</Fact>}
          </dl>
          {account.status === "rejected" && account.rejection_reason && (
            <p className="text-sm text-destructive">{account.rejection_reason}</p>
          )}
          <Button variant="outline" onClick={() => setEditing(true)}>
            {t("Change number")}
          </Button>
          <p className="text-xs text-muted-foreground">{t("Changing the number means Biponi verifies it again.")}</p>
        </div>
      ) : (
        <form onSubmit={save} className="space-y-3" noValidate>
          <div>
            <label htmlFor={`${id}-number`} className="text-sm font-medium">
              {t("bKash number")}
            </label>
            <input
              id={`${id}-number`}
              inputMode="tel"
              autoComplete="tel"
              placeholder="01XXXXXXXXX"
              className={fieldClass}
              value={number}
              onChange={(e) => {
                setNumber(e.target.value);
                setError(null);
              }}
            />
          </div>
          <div>
            <label htmlFor={`${id}-holder`} className="text-sm font-medium">
              {t("Account holder name")}
            </label>
            <input
              id={`${id}-holder`}
              autoComplete="name"
              maxLength={100}
              className={fieldClass}
              value={holder}
              onChange={(e) => {
                setHolder(e.target.value);
                setError(null);
              }}
            />
          </div>
          <div>
            <label htmlFor={`${id}-type`} className="text-sm font-medium">
              {t("Account type")}
            </label>
            <select id={`${id}-type`} className={fieldClass} value={type} onChange={(e) => setType(e.target.value as PayoutAccountType)}>
              <option value="personal">{t("Personal")}</option>
              <option value="agent">{t("Agent")}</option>
              <option value="merchant">{t("Merchant")}</option>
            </select>
          </div>
          <ActionError message={error} />
          <p className="text-xs text-muted-foreground">{t("Biponi never asks for your bKash PIN. Only the number is needed to send you money.")}</p>
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="animate-spin" />}
              {t("Save number")}
            </Button>
            {account && (
              <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                {t("Cancel")}
              </Button>
            )}
          </div>
        </form>
      )}
    </Panel>
  );
}
