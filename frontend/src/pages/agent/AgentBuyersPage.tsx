// /agent/buyers — Premium Verification of the buyers in the agent's district: review the business
// details they registered with, approve (users.is_verified = true) or reject with a reason.
import { useState } from "react";
import { BadgeCheck, Building2, CheckCircle2, Loader2, MapPin, Phone, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "../../components/language-context";
import { PageHeader } from "../../components/kit/PageHeader";
import { EmptyState, ErrorState, SkeletonRows } from "../../components/kit/States";
import { Pill } from "../../components/admin/AdminKit";
import { Button } from "../../components/ui/button";
import { RejectVerification } from "../../components/verification/RejectVerification";
import { useLiveResource } from "../../hooks/use-live-resource";
import { districtAgentApi } from "../../api/districtAgentApi";
import { ApiError } from "../../lib/api";
import { formatDay } from "../../lib/admin-api";
import { pickName } from "../../lib/listing-review-format";
import { cn } from "../../lib/utils";
import type { DistrictFarmerSummary } from "../../types/districtAgent";

type Tab = "pending" | "verified";

export function AgentBuyersPage() {
  const { t, language } = useLanguage();
  const buyers = useLiveResource("agent-buyers", () => districtAgentApi.listBuyers());
  const [tab, setTab] = useState<Tab>("pending");
  const [busyId, setBusyId] = useState<string | null>(null);

  async function approve(buyerId: string) {
    if (busyId) return;
    setBusyId(buyerId);
    try {
      const updated = await districtAgentApi.verifyBuyer(buyerId);
      const rows = buyers.state.status === "success" ? buyers.state.data : [];
      buyers.setData(rows.map((b) => (b.user_id === buyerId ? { ...b, ...updated } : b)));
      toast.success(t("Premium Verification approved"));
    } catch (error) {
      toast.error(t(error instanceof ApiError ? error.message : "Could not verify this buyer."));
    } finally {
      setBusyId(null);
    }
  }

  const all = buyers.state.status === "success" ? buyers.state.data : [];
  const shown = all.filter((b) => (tab === "verified" ? b.is_verified : !b.is_verified));
  const count = (verified: boolean) => all.filter((b) => b.is_verified === verified).length;

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-5 sm:px-6 sm:py-8 lg:px-8">
      <PageHeader
        eyebrow={t("District agent")}
        title={t("Buyer verification")}
        description={t("Buyers in your district. Premium Verification lets a buyer publish purchase posts; every buyer can already use the marketplace.")}
        actions={
          <Button type="button" variant="outline" size="sm" onClick={buyers.reload}>
            <RefreshCw aria-hidden />
            {t("Refresh")}
          </Button>
        }
      />

      <div role="tablist" aria-label={t("Buyer verification")} className="flex flex-wrap gap-2">
        {(["pending", "verified"] as const).map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            onClick={() => setTab(value)}
            className={cn(
              "min-h-10 rounded-xl border px-3.5 text-sm font-semibold",
              tab === value ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted",
            )}
          >
            {t(value === "pending" ? "Pending Premium Verification" : "Premium Verified")} ({t(String(count(value === "verified")))})
          </button>
        ))}
      </div>

      {buyers.state.status === "loading" ? (
        <SkeletonRows rows={3} />
      ) : buyers.state.status === "error" ? (
        <ErrorState message={buyers.state.error.message} onRetry={buyers.reload} />
      ) : shown.length === 0 ? (
        <EmptyState
          title={tab === "pending" ? "No buyers waiting" : "No Premium Verified buyers yet"}
          body="Buyers who register in your district appear here."
        />
      ) : (
        <ul className="space-y-3">
          {shown.map((b) => (
            <BuyerCard key={b.user_id} buyer={b} language={language} busy={busyId === b.user_id} onApprove={() => void approve(b.user_id)} />
          ))}
        </ul>
      )}
    </div>
  );
}

function BuyerCard({
  buyer,
  language,
  busy,
  onApprove,
}: {
  buyer: DistrictFarmerSummary;
  language: string;
  busy: boolean;
  onApprove: () => void;
}) {
  const { t } = useLanguage();
  const place = [
    pickName(language, buyer.upazila_name_en || buyer.upazila?.en, buyer.upazila_name_bn || buyer.upazila?.bn),
    pickName(language, buyer.district_name_en || buyer.district?.en, buyer.district_name_bn || buyer.district?.bn),
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <li className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-display text-lg font-semibold">{buyer.business_name || buyer.full_name}</p>
          {buyer.business_name && <p className="text-sm text-muted-foreground">{buyer.full_name}</p>}
        </div>
        {buyer.is_verified ? (
          <Pill tone="good">
            <BadgeCheck className="size-3.5" aria-hidden />
            {t("Premium Verified")}
          </Pill>
        ) : (
          <Pill tone="warn">{t("Pending Premium Verification")}</Pill>
        )}
      </div>
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div className="flex items-center gap-1.5">
          <Building2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <dt className="text-muted-foreground">{t("Buyer type")}:</dt>
          <dd className="font-medium">{buyer.buyer_type ? t(buyer.buyer_type) : t("Not given")}</dd>
        </div>
        <div className="flex items-center gap-1.5">
          <dt className="text-muted-foreground">{t("Trade licence")}:</dt>
          <dd className="font-medium tabular">{buyer.trade_license_no || t("Not given")}</dd>
        </div>
        <div className="flex items-center gap-1.5">
          <Phone className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <dd>
            <a href={`tel:${buyer.phone}`} className="tabular text-primary hover:underline">{buyer.phone}</a>
          </dd>
        </div>
        <div className="flex items-center gap-1.5">
          <MapPin className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <dd>{[buyer.delivery_address, place].filter(Boolean).join(" · ") || t("No location on this account")}</dd>
        </div>
        {buyer.created_at && (
          <div className="text-muted-foreground">
            {t("Joined")}: {formatDay(buyer.created_at, language)}
          </div>
        )}
      </dl>
      {!buyer.is_verified && (
        <div className="flex flex-wrap items-start gap-2 border-t pt-3">
          <p className="w-full text-sm text-muted-foreground">
            {t("Check the business and its trade licence before approving.")}
          </p>
          <Button type="button" size="sm" disabled={busy} onClick={onApprove}>
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <CheckCircle2 className="size-4" aria-hidden />}
            {t("Approve Premium Verification")}
          </Button>
          <RejectVerification userId={buyer.user_id} />
        </div>
      )}
    </li>
  );
}
