import { useId, useState } from "react";
import { Banknote, Loader2, Lock } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { ActionError } from "../trade/TradeBits";
import { useApiResource } from "../../hooks/use-api-resource";
import { ApiError } from "../../lib/api";
import { fieldClass } from "../../lib/buyer";
import { paymentApi } from "../../lib/payment-api";
import { collectionStatusInfo, formatDateTime, isDeliveryCode, parseAmount } from "../../lib/payment-format";
import type { CodTask } from "../../lib/payment-types";
import { StatusPill, Taka } from "./PaymentBits";

/**
 * Cash on delivery, for whoever hands the crop over (the assigned driver, or the farmer when
 * there is no transport): take the cash, type the amount and the buyer's 6-digit delivery
 * code. The server checks both; after 5 wrong codes only an admin can unlock it. Renders
 * nothing when this order has no cash to collect for the signed-in person.
 */
export function CodCollectPanel({ orderId, onCollected }: { orderId: string; onCollected?: (task: CodTask) => void }) {
  const resource = useApiResource(orderId, (signal) => paymentApi.codTask(orderId, signal));
  const [task, setTask] = useState<CodTask | null>(null);
  const current = task ?? (resource.state.status === "success" ? resource.state.data : null);
  if (!current) return null;
  return (
    <CodCollectCard
      task={current}
      onChange={(next) => {
        setTask(next);
        if (next.status === "collected") onCollected?.(next);
      }}
    />
  );
}

export function CodCollectCard({ task, onChange }: { task: CodTask; onChange: (task: CodTask) => void }) {
  const { t } = useLanguage();
  const id = useId();
  const [amount, setAmount] = useState(task.amount_expected ?? "");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failOpen, setFailOpen] = useState(false);

  async function collect() {
    const parsed = parseAmount(String(amount));
    if (!parsed.ok) return setError(parsed.message);
    if (!isDeliveryCode(code)) return setError("Enter the buyer's 6-digit delivery code.");
    setBusy(true);
    setError(null);
    try {
      const next = await paymentApi.collectCod(task.order_id, parsed.value, code.trim());
      setCode("");
      onChange(next);
      toast.success(t("Cash collection recorded."));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
      // A wrong code is counted on the server: reload to show the attempts left.
      if (err instanceof ApiError && [400, 409, 422, 423].includes(err.status)) {
        paymentApi.codTask(task.order_id).then(onChange, () => undefined);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-xl border border-warning/50 bg-warning/5 p-4 sm:p-5" aria-labelledby={`${id}-title`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="flex size-9 items-center justify-center rounded-lg bg-warning/25 text-warning-foreground">
            <Banknote className="size-5" aria-hidden />
          </span>
          <div>
            <h2 id={`${id}-title`} className="font-display text-lg font-semibold leading-tight">
              {t("Cash on delivery")}
            </h2>
            {task.buyer_name && (
              <p className="text-xs text-muted-foreground">
                {t("Buyer")}: {task.buyer_name}
                {task.crop_name ? ` · ${t(task.crop_name)}` : ""}
              </p>
            )}
          </div>
        </div>
        <StatusPill info={collectionStatusInfo(task.locked ? "failed" : task.status)} />
      </div>

      <p className="text-sm">
        {t("Amount to collect")}:{" "}
        <strong className="font-display text-xl">
          <Taka value={task.amount_expected} />
        </strong>
      </p>

      {task.status === "pending" && task.locked && (
        <p role="alert" className="flex items-start gap-2 rounded-md bg-destructive/10 p-2.5 text-sm text-destructive">
          <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t("Too many wrong codes. Collection is locked until a Biponi admin unlocks it.")}
        </p>
      )}

      {task.status === "pending" && !task.locked && !task.can_collect && (
        <p className="text-sm text-muted-foreground">
          {t("You can record the cash once the delivery is under way and you are at the buyer.")}
        </p>
      )}

      {task.status === "pending" && task.can_collect && !task.locked && (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {t("Take the cash, then ask the buyer for the 6-digit delivery code shown on their order page.")}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={`${id}-amount`} className="text-sm font-medium">
                {t("Cash received (৳)")}
              </label>
              <input
                id={`${id}-amount`}
                inputMode="decimal"
                autoComplete="off"
                className={fieldClass}
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setError(null);
                }}
              />
            </div>
            <div>
              <label htmlFor={`${id}-code`} className="text-sm font-medium">
                {t("Delivery code")}
              </label>
              <input
                id={`${id}-code`}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                className={`${fieldClass} font-mono tracking-[0.3em]`}
                value={code}
                onChange={(e) => {
                  setCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                  setError(null);
                }}
              />
            </div>
          </div>
          {task.attempts_left < 5 && (
            <p className="text-xs text-destructive">
              {t("Attempts left")}: {t(String(task.attempts_left))}
            </p>
          )}
          <ActionError message={error} />
          <div className="flex flex-wrap gap-2">
            <Button onClick={collect} disabled={busy}>
              {busy && <Loader2 className="animate-spin" />}
              {t("Confirm cash received")}
            </Button>
            <Button variant="outline" onClick={() => setFailOpen(true)} disabled={busy}>
              {t("Could not collect")}
            </Button>
          </div>
        </div>
      )}

      {task.status === "collected" && (
        <div className="space-y-1 text-sm">
          <p>
            {t("Collected")}: <Taka value={task.amount_collected} className="font-semibold" />
            {task.collected_at && <span className="text-muted-foreground"> · {t(formatDateTime(task.collected_at))}</span>}
          </p>
          {task.remittance_due && Number(task.remittance_due) > 0 && (
            <p className="text-muted-foreground">
              {t("Hand over to Biponi")}: <Taka value={task.remittance_due} className="font-semibold text-foreground" />
            </p>
          )}
        </div>
      )}

      {task.status === "failed" && task.failure_reason && (
        <p className="text-sm text-muted-foreground">
          {t("Reason")}: {task.failure_reason}
        </p>
      )}

      <FailCodDialog
        open={failOpen}
        orderId={task.order_id}
        onClose={() => setFailOpen(false)}
        onDone={(next) => {
          setFailOpen(false);
          onChange(next);
        }}
      />
    </section>
  );
}

function FailCodDialog({
  open,
  orderId,
  onClose,
  onDone,
}: {
  open: boolean;
  orderId: string;
  onClose: () => void;
  onDone: (task: CodTask) => void;
}) {
  const { t } = useLanguage();
  const id = useId();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (reason.trim().length < 3) return setError("Give a reason of at least 3 characters.");
    setBusy(true);
    setError(null);
    try {
      onDone(await paymentApi.failCod(orderId, reason.trim()));
      setReason("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("Could not collect the cash?")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("Tell Biponi what happened (for example, the buyer refused or was not there). An admin will follow up.")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div>
          <label htmlFor={`${id}-reason`} className="text-sm font-medium">
            {t("Reason")}
          </label>
          <textarea
            id={`${id}-reason`}
            rows={3}
            maxLength={500}
            className={fieldClass}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setError(null);
            }}
          />
        </div>
        <ActionError message={error} />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{t("Back")}</AlertDialogCancel>
          <Button variant="destructive" onClick={submit} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />}
            {t("Report not collected")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
