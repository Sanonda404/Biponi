import { useState } from "react";
import { Check, Loader2, X } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { ApiError } from "../../lib/api";
import { formatQuantity, unitOf } from "../../lib/units";
import { tradeApi } from "../../lib/trade-api";
import { formatDateTime, roleLabel } from "../../lib/trade-format";
import type { Sample } from "../../lib/trade-types";
import { ActionError, Detail, ListingRefSummary, PartyLine, TradeStatusBadge } from "./TradeBits";
import { SampleDeliveryInfo } from "./SampleDeliveryInfo";

/**
 * One sample request. Approve / Reject appear only when the server allows them (the
 * listing's farmer, while the request is still waiting); the backend checks again.
 */
export function SampleCard({
  sample,
  onChange,
  onConflict,
}: {
  sample: Sample;
  onChange: (sample: Sample) => void;
  onConflict?: () => void;
}) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const counterpartyRole = sample.my_role === "buyer" ? "farmer" : "buyer";

  async function answer(kind: "approve" | "reject") {
    setBusy(kind);
    setError(null);
    try {
      const updated = kind === "approve" ? await tradeApi.approveSample(sample.sample_id) : await tradeApi.rejectSample(sample.sample_id);
      onChange(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
      if (err instanceof ApiError && err.status === 409) onConflict?.();
    } finally {
      setBusy(null);
    }
  }

  return (
    <article className="space-y-3 rounded-lg border bg-card p-4" aria-label={t("Sample request")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <ListingRefSummary listing={sample.listing} />
        <TradeStatusBadge kind="sample" status={sample.status} />
      </div>
      <PartyLine party={sample.counterparty} role={roleLabel(counterpartyRole)} />
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
        <Detail label="Sample size">{t(formatQuantity(sample.quantity_kg, unitOf(sample.listing)))}</Detail>
        <Detail label="Requested on">{t(formatDateTime(sample.requested_at))}</Detail>
        {sample.delivered_at && <Detail label="Delivered on">{t(formatDateTime(sample.delivered_at))}</Detail>}
      </dl>
      {sample.note && (
        <p className="text-sm">
          <span className="text-muted-foreground">{t("Note")}:</span> {sample.note}
        </p>
      )}
      {sample.feedback && (
        <p className="text-sm">
          <span className="text-muted-foreground">{t("Feedback")}:</span> {sample.feedback}
        </p>
      )}
      {sample.delivery && <SampleDeliveryInfo delivery={sample.delivery} />}
      {sample.status === "cancelled" && (
        <p className="text-xs text-muted-foreground">{t("Closed because the listing was cancelled.")}</p>
      )}
      <ActionError message={error} />
      {(sample.permissions.can_approve || sample.permissions.can_reject) && (
        <div className="flex flex-wrap gap-2">
          {sample.permissions.can_approve && (
            <Button size="sm" onClick={() => answer("approve")} disabled={busy !== null}>
              {busy === "approve" ? <Loader2 className="animate-spin" /> : <Check />}
              {t("Approve")}
            </Button>
          )}
          {sample.permissions.can_reject && (
            <Button size="sm" variant="outline" onClick={() => answer("reject")} disabled={busy !== null}>
              {busy === "reject" ? <Loader2 className="animate-spin" /> : <X />}
              {t("Reject")}
            </Button>
          )}
        </div>
      )}
    </article>
  );
}
