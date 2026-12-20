import { Link } from "react-router-dom";
import { ArrowRight, CalendarDays, MapPin, Package, Wallet } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { DeliveryStatus } from "../marketplace/DeliveryStatus";
import {
  cropName,
  formatDate,
  formatTaka,
  locationLabel,
} from "../../lib/marketplace-query";
import { formatQuantity } from "../../lib/units";
import { jobPath, loadText, vehicleLabel } from "../../lib/transport-format";
import { nextDriverStep } from "../../lib/delivery-stages";
import type {
  DriverPaymentMode,
  TransportJob,
} from "../../lib/transport-types";

function driverPaymentModeLabel(
  mode: DriverPaymentMode | null | undefined,
): string | null {
  if (mode === "on_driver_confirm") {
    return "Driver pay: Settle on driver confirmation";
  }
  if (mode === "cash_to_driver") {
    return "Driver pay: Cash to driver (COD)";
  }
  return null;
}

/** Where from and where to (union level), crop, load and dates of a transport job. */
export function RouteSummary({ job }: { job: TransportJob }) {
  const { t, language } = useLanguage();
  const from =
    locationLabel(job.pickup_area, language) || t("Pickup area not set");
  const to =
    locationLabel(job.destination_area, language) ||
    t("Destination area not set");
  const paymentMode = job.driver_payment_mode;
  const paymentLabel = driverPaymentModeLabel(paymentMode);

  return (
    <div className="space-y-1.5 text-sm">
      <p className="flex items-start gap-2">
        <MapPin className="mt-0.5 size-4 shrink-0 text-primary" />
        <span>
          {from} <span className="text-muted-foreground">→</span> {to}
        </span>
      </p>
      <p className="flex items-center gap-2">
        <Package className="size-4 shrink-0 text-primary" />
        <span>
          {cropName(job.order.crop, language)} ·{" "}
          {t(formatQuantity(job.order.quantity_kg, job.order.selling_unit))}
          {job.order.selling_unit !== "kg"
            ? ` · ${t(loadText(job.total_load_kg))}`
            : ""}
          {job.required_vehicle_type
            ? ` · ${t(vehicleLabel(job.required_vehicle_type))}`
            : ""}
        </span>
      </p>
      {(job.pickup_date || job.expected_delivery_date) && (
        <p className="flex items-center gap-2 text-muted-foreground">
          <CalendarDays className="size-4 shrink-0 text-primary" />
          {t("Pickup")} {t(formatDate(job.pickup_date ?? "—"))} ·{" "}
          {t("Delivery")} {t(formatDate(job.expected_delivery_date ?? "—"))}
        </p>
      )}
      {paymentLabel && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Wallet className="size-3.5 shrink-0 text-primary" />
          <span>{t(paymentLabel)}</span>
        </p>
      )}
    </div>
  );
}

/** A transport job in a list (driver board, deliveries page, order page). */
export function TransportJobCard({ job }: { job: TransportJob }) {
  const { t } = useLanguage();
  const mine = job.my_latest_offer;
  // The assigned driver sees what to do next right on the card (the job page has the button).
  const nextStep =
    job.my_relation === "driver" && job.assigned_to_me
      ? nextDriverStep(job.status, job.progress_pct)
      : null;

  return (
    <article className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <RouteSummary job={job} />
      {job.conditions && (
        <p className="rounded bg-muted px-2 py-1 text-xs">{job.conditions}</p>
      )}
      <DeliveryStatus job={job} />
      {job.status === "open" && job.my_relation !== "prospective_driver" && (
        <p className="text-xs text-muted-foreground">
          {t(`${job.offer_count} driver(s) made offers`)}
        </p>
      )}
      {mine && (
        <p
          role="status"
          className="rounded bg-accent px-3 py-2 text-xs text-accent-foreground"
        >
          {t("Your latest offer")}: {t(formatTaka(mine.fare))} ·{" "}
          {t(mine.status === "pending" ? "Waiting for answer" : mine.status)}
        </p>
      )}
      {job.cancellation?.reason && (
        <p className="text-xs text-destructive">
          {t("Cancelled")}: {job.cancellation.reason}
        </p>
      )}
      {nextStep && (
        <p className="rounded-md border border-primary/30 bg-secondary/40 px-3 py-2 text-xs">
          <span className="font-semibold text-primary">
            {t("Your next step")}:
          </span>{" "}
          {t(nextStep)}
        </p>
      )}
      <Button
        variant={nextStep ? "default" : "outline"}
        size="sm"
        className="mt-auto self-start"
        asChild
      >
        <Link to={jobPath(job.job_id)}>
          {t(nextStep ? "Continue delivery" : "Open delivery")}
          <ArrowRight />
        </Link>
      </Button>
    </article>
  );
}