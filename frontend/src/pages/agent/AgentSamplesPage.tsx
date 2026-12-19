// /agent/samples — sample requests of the agent's district. Once the farmer has approved one,
// the agent enters the driver the buyer's company provides (not a Biponi driver) and moves the
// delivery forward; buyer and farmer see the driver and are notified at each step.
import { useState, type FormEvent } from "react";
import { Loader2, MapPin, RefreshCw, Truck, UserRound } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "../../components/language-context";
import { PageHeader } from "../../components/kit/PageHeader";
import { EmptyState, ErrorState, SkeletonRows } from "../../components/kit/States";
import { Pill } from "../../components/admin/AdminKit";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { SampleDeliveryInfo } from "../../components/trade/SampleDeliveryInfo";
import { SAMPLE_STAGES } from "../../lib/sample-delivery";
import { useLiveResource } from "../../hooks/use-live-resource";
import { districtAgentApi } from "../../api/districtAgentApi";
import { ApiError } from "../../lib/api";
import { formatDateTime } from "../../lib/trade-format";
import { pickName } from "../../lib/listing-review-format";
import { cn } from "../../lib/utils";
import type { AgentSample, SampleDriverBody } from "../../types/districtAgent";
import type { SampleDeliveryStage } from "../../lib/trade-types";

type Tab = "active" | "waiting" | "closed";

const STATUS_LABEL: Record<string, string> = {
  requested: "Waiting for farmer",
  approved: "Approved",
  shipped: "On the way",
  delivered: "Delivered",
  rejected: "Rejected",
  cancelled: "Cancelled",
};

function tabOf(sample: AgentSample): Tab {
  if (sample.status === "requested") return "waiting";
  if (sample.status === "approved" || sample.status === "shipped") return "active";
  return "closed";
}

export function AgentSamplesPage() {
  const { t } = useLanguage();
  const samples = useLiveResource("agent-samples", () => districtAgentApi.listSamples());
  const [tab, setTab] = useState<Tab>("active");

  const all = samples.state.status === "success" ? samples.state.data : [];
  const shown = all.filter((s) => tabOf(s) === tab);
  const replace = (updated: AgentSample) =>
    samples.setData(all.map((s) => (s.sample_id === updated.sample_id ? updated : s)));

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-5 sm:px-6 sm:py-8 lg:px-8">
      <PageHeader
        eyebrow={t("District agent")}
        title={t("Sample deliveries")}
        description={t("Sample requests in your district. After the farmer approves, enter the driver provided by the buyer's company and update the delivery.")}
        actions={
          <Button type="button" variant="outline" size="sm" onClick={samples.reload}>
            <RefreshCw aria-hidden />
            {t("Refresh")}
          </Button>
        }
      />

      <div role="tablist" aria-label={t("Sample deliveries")} className="flex flex-wrap gap-2">
        {(["active", "waiting", "closed"] as const).map((value) => (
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
            {t(value === "active" ? "To deliver" : value === "waiting" ? "Waiting for farmer" : "Closed")} (
            {t(String(all.filter((s) => tabOf(s) === value).length))})
          </button>
        ))}
      </div>

      {samples.state.status === "loading" ? (
        <SkeletonRows rows={3} />
      ) : samples.state.status === "error" ? (
        <ErrorState message={samples.state.error.message} onRetry={samples.reload} />
      ) : shown.length === 0 ? (
        <EmptyState title="No sample requests here" body="Sample requests for listings in your district appear here." />
      ) : (
        <ul className="space-y-3">
          {shown.map((s) => (
            <SampleRow key={s.sample_id} sample={s} onChange={replace} />
          ))}
        </ul>
      )}
    </div>
  );
}

function SampleRow({ sample, onChange }: { sample: AgentSample; onChange: (s: AgentSample) => void }) {
  const { t, language } = useLanguage();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  async function run(key: string, action: () => Promise<AgentSample>, done: string) {
    if (busy) return;
    setBusy(key);
    try {
      onChange(await action());
      setEditing(false);
      toast.success(t(done));
    } catch (error) {
      toast.error(t(error instanceof ApiError ? error.message : "Something went wrong. Please try again."));
    } finally {
      setBusy(null);
    }
  }

  const buyerName = sample.buyer.business_name || sample.buyer.full_name;
  const stageLabel = (stage: SampleDeliveryStage) => SAMPLE_STAGES.find((s) => s.stage === stage)?.label ?? stage;

  return (
    <li className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-display text-lg font-semibold">
            {pickName(language, sample.product_en, sample.product_bn)}
            {sample.quantity_kg && <span className="text-sm font-normal text-muted-foreground"> · {sample.quantity_kg} {t("kg")}</span>}
          </p>
          {sample.requested_at && (
            <p className="text-xs text-muted-foreground">
              {t("Requested on")} {t(formatDateTime(sample.requested_at))}
            </p>
          )}
        </div>
        <Pill tone={sample.status === "delivered" ? "good" : sample.status === "requested" ? "warn" : "muted"}>
          {t(STATUS_LABEL[sample.status] ?? sample.status)}
        </Pill>
      </div>

      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <Party label="Buyer" name={buyerName} sub={sample.buyer.business_name ? sample.buyer.full_name : null} phone={sample.buyer.phone} />
        <Party label="Farmer" name={sample.farmer.full_name} phone={sample.farmer.phone} />
        <Place label="Pickup location" value={sample.pickup_location} />
        <Place label="Delivery address" value={sample.delivery_address} />
      </dl>
      {sample.note && (
        <p className="text-sm">
          <span className="text-muted-foreground">{t("Note")}:</span> {sample.note}
        </p>
      )}

      {sample.delivery && <SampleDeliveryInfo delivery={sample.delivery} />}

      {editing ? (
        <DriverForm
          initial={sample.delivery}
          busy={busy === "driver"}
          onCancel={() => setEditing(false)}
          onSubmit={(body) =>
            void run("driver", () => districtAgentApi.assignSampleDriver(sample.sample_id, body),
              sample.delivery ? "Driver details updated" : "Driver assigned")
          }
        />
      ) : (
        <div className="flex flex-wrap gap-2">
          {sample.can_assign && (
            <Button size="sm" variant={sample.delivery ? "outline" : "default"} onClick={() => setEditing(true)} disabled={busy !== null}>
              <Truck aria-hidden />
              {t(sample.delivery ? "Change driver" : "Assign driver")}
            </Button>
          )}
          {sample.next_stages.map((stage) => (
            <Button
              key={stage}
              size="sm"
              variant={stage === sample.next_stages[0] ? "default" : "outline"}
              disabled={busy !== null}
              onClick={() =>
                void run(stage, () => districtAgentApi.updateSampleStage(sample.sample_id, stage as Exclude<SampleDeliveryStage, "assigned">),
                  "Delivery updated")
              }
            >
              {busy === stage && <Loader2 className="animate-spin" aria-hidden />}
              {t("Mark")}: {t(stageLabel(stage))}
            </Button>
          ))}
          {sample.status === "requested" && (
            <p className="text-xs text-muted-foreground">{t("A driver can be assigned after the farmer approves the sample.")}</p>
          )}
        </div>
      )}
    </li>
  );
}

function Party({ label, name, sub, phone }: { label: string; name: string; sub?: string | null; phone?: string | null }) {
  const { t } = useLanguage();
  return (
    <div className="flex items-start gap-1.5">
      <UserRound className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <div>
        <dt className="text-muted-foreground">{t(label)}</dt>
        <dd className="font-medium">
          {name}
          {sub && <span className="font-normal text-muted-foreground"> · {sub}</span>}
          {phone && (
            <a href={`tel:${phone}`} className="ml-1 font-normal text-primary hover:underline">
              {phone}
            </a>
          )}
        </dd>
      </div>
    </div>
  );
}

function Place({ label, value }: { label: string; value: string }) {
  const { t } = useLanguage();
  return (
    <div className="flex items-start gap-1.5">
      <MapPin className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <div>
        <dt className="text-muted-foreground">{t(label)}</dt>
        <dd className="font-medium">{value || t("Not given")}</dd>
      </div>
    </div>
  );
}

function DriverForm({
  initial,
  busy,
  onSubmit,
  onCancel,
}: {
  initial: AgentSample["delivery"];
  busy: boolean;
  onSubmit: (body: SampleDriverBody) => void;
  onCancel: () => void;
}) {
  const { t } = useLanguage();
  const [form, setForm] = useState<SampleDriverBody>({
    driver_name: initial?.driver_name ?? "",
    driver_phone: initial?.driver_phone ?? "",
    vehicle_type: initial?.vehicle_type ?? "",
    vehicle_reg_no: initial?.vehicle_reg_no ?? "",
  });
  const set = (key: keyof SampleDriverBody) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });
  const valid = form.driver_name.trim() && form.driver_phone.trim() && form.vehicle_type.trim();

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid || busy) return;
    onSubmit({ ...form, vehicle_reg_no: form.vehicle_reg_no?.trim() || null });
  }

  const field = "space-y-1 text-sm";
  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border p-3" aria-label={t("Company-provided driver")}>
      <p className="text-sm font-semibold">{t("Company-provided driver")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={field}>
          <span>{t("Driver name")} *</span>
          <Input required maxLength={120} value={form.driver_name} onChange={set("driver_name")} />
        </label>
        <label className={field}>
          <span>{t("Driver phone")} *</span>
          <Input required type="tel" inputMode="tel" maxLength={20} value={form.driver_phone} onChange={set("driver_phone")} placeholder="01XXXXXXXXX" />
        </label>
        <label className={field}>
          <span>{t("Vehicle type")} *</span>
          <Input required maxLength={60} value={form.vehicle_type} onChange={set("vehicle_type")} placeholder={t("e.g. Pickup van")} />
        </label>
        <label className={field}>
          <span>{t("Registration number (optional)")}</span>
          <Input maxLength={40} value={form.vehicle_reg_no ?? ""} onChange={set("vehicle_reg_no")} />
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={!valid || busy}>
          {busy && <Loader2 className="animate-spin" aria-hidden />}
          {t("Save driver")}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel} disabled={busy}>
          {t("Cancel")}
        </Button>
      </div>
    </form>
  );
}
