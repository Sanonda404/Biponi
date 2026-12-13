import { useId, useState } from "react";
import { Loader2 } from "lucide-react";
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
import { ApiError } from "../../lib/api";
import { fieldClass } from "../../lib/buyer";
import { formatQuantity, unitOf } from "../../lib/units";
import { tradeApi } from "../../lib/trade-api";
import { validateCancelReason } from "../../lib/trade-format";
import type { Order } from "../../lib/trade-types";
import { TRADE_LIMITS } from "../../lib/trade-types";
import { ActionError } from "./TradeBits";

/** Confirm and cancel a confirmed order; a reason (3-500 characters) is required. */
export function CancelOrderDialog({
  order,
  open,
  onClose,
  onCancelled,
  onConflict,
}: {
  order: Order;
  open: boolean;
  onClose: () => void;
  onCancelled: (order: Order) => void;
  onConflict?: () => void;
}) {
  const { t } = useLanguage();
  const id = useId();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function cancel() {
    const result = validateCancelReason(reason);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const updated = await tradeApi.cancelOrder(order.order_id, result.value);
      setReason("");
      onCancelled(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
      if (err instanceof ApiError && err.status === 409) onConflict?.();
    } finally {
      setBusy(false);
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("Cancel this order?")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("The quantity goes back to the listing and the other side sees your reason. This cannot be undone.")}{" "}
            ({t(formatQuantity(order.quantity_kg, unitOf(order.listing)))})
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div>
          <label htmlFor={`${id}-reason`} className="text-sm font-medium">
            {t("Reason for cancelling")}
          </label>
          <textarea
            id={`${id}-reason`}
            rows={3}
            maxLength={TRADE_LIMITS.reason}
            className={fieldClass}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setError(null);
            }}
            aria-invalid={error ? true : undefined}
          />
        </div>
        <ActionError message={error} />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{t("Keep order")}</AlertDialogCancel>
          <Button variant="destructive" onClick={cancel} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />}
            {t("Cancel order")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
