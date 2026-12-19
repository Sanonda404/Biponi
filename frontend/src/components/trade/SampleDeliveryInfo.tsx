// The company-provided driver of a sample delivery (entered by the district agent) and how far
// the delivery has got. Shown to the buyer, the farmer and the agent.
import { Check, Phone, Truck } from "lucide-react";
import { useLanguage } from "../language-context";
import { formatDateTime } from "../../lib/trade-format";
import { cn } from "../../lib/utils";
import type { SampleDelivery, SampleDeliveryStage } from "../../lib/trade-types";
import { SAMPLE_STAGES } from "../../lib/sample-delivery";


function stageTime(delivery: SampleDelivery, stage: SampleDeliveryStage): string | null {
  if (stage === "assigned") return delivery.assigned_at;
  if (stage === "picked_up") return delivery.picked_up_at;
  if (stage === "in_transit") return delivery.in_transit_at;
  return delivery.delivered_at;
}

export function SampleDeliveryInfo({ delivery }: { delivery: SampleDelivery }) {
  const { t } = useLanguage();
  const reached = SAMPLE_STAGES.findIndex((s) => s.stage === delivery.stage);
  return (
    <section className="space-y-3 rounded-lg border bg-muted/40 p-3" aria-label={t("Sample delivery")}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <Truck className="size-4 text-primary" aria-hidden />
          {delivery.driver_name}
        </span>
        <a href={`tel:${delivery.driver_phone}`} className="inline-flex items-center gap-1 text-primary hover:underline">
          <Phone className="size-3.5" aria-hidden />
          {delivery.driver_phone}
        </a>
        <span className="text-muted-foreground">
          {delivery.vehicle_type}
          {delivery.vehicle_reg_no ? ` · ${delivery.vehicle_reg_no}` : ""}
        </span>
      </div>
      <ol className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        {SAMPLE_STAGES.map((s, index) => {
          const done = index <= reached;
          const at = stageTime(delivery, s.stage);
          return (
            <li key={s.stage} className={cn("flex items-start gap-1.5", done ? "text-foreground" : "text-muted-foreground")}>
              <span
                className={cn(
                  "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border",
                  done ? "border-primary bg-primary text-primary-foreground" : "bg-card",
                )}
                aria-hidden
              >
                {done && <Check className="size-3" />}
              </span>
              <span>
                <span className="block font-medium">{t(s.label)}</span>
                {done && at && <span className="block text-muted-foreground">{t(formatDateTime(at))}</span>}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
