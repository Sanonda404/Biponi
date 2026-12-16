// The listings of one status (live, rejected, sold / closed) for the admin listings screen:
// photos, crop, quantity in the listing's own unit, price, seller, place, who reviewed it and
// why. A live listing can be taken down with a reason (audited); the farmer can then correct
// it and send it for review again. A rejected listing is never restored from here.
import { useCallback, useState } from "react";
import { BadgeCheck, EyeOff, ImageOff, MapPin } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "../language-context";
import { ActionDialog } from "../finance/ActionDialog";
import { PagedList } from "../finance/FinanceKit";
import { Button } from "../ui/button";
import { Pill, SearchBox } from "./AdminKit";
import { useLiveResource } from "../../hooks/use-live-resource";
import { adminApi, humanize, pickName, taka, type AdminListingRow, formatWhen, toneOf } from "../../lib/admin-api";
import { formatQuantity, perUnitLabel, unitOf } from "../../lib/units";
import type { SellingUnit } from "../../lib/marketplace-types";

export function AdminListingCard({ item, onTakeDown }: { item: AdminListingRow; onTakeDown?: (item: AdminListingRow) => void }) {
  const { t, language } = useLanguage();
  const unit = unitOf({ selling_unit: item.unit as SellingUnit });
  const place = [pickName(language, item.upazila_en, item.upazila_bn), pickName(language, item.district_en, item.district_bn)]
    .filter(Boolean)
    .join(", ");
  return (
    <li className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row">
      <div className="flex shrink-0 gap-1.5">
        {item.photos.length === 0 ? (
          <span className="flex size-20 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <ImageOff className="size-5" aria-label={t("No photo")} />
          </span>
        ) : (
          item.photos.slice(0, 2).map((src) => (
            <img key={src} src={src} alt="" loading="lazy" className="size-20 rounded-lg border object-cover" />
          ))
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className="font-semibold">{pickName(language, item.crop_en, item.crop_bn)}</p>
          <Pill tone={toneOf(item.status)}>{t(humanize(item.status === "active" ? "live" : item.status))}</Pill>
        </div>
        <p className="text-sm tabular">
          {t(formatQuantity(item.available, unit))} {t("of")} {t(formatQuantity(item.quantity, unit))} ·{" "}
          {taka(item.price_per_unit)} {t(perUnitLabel(unit))}
        </p>
        <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          {item.farmer_name}
          {item.farmer_verified && <BadgeCheck className="size-3.5 text-primary" aria-label={t("Verified farmer")} />}
          <span aria-hidden>·</span>
          <MapPin className="size-3.5" aria-hidden />
          {place || t("No location on this account")}
          <span aria-hidden>·</span>
          {t(String(item.orders))} {t("orders")}
        </p>
        {item.reviewed_at && (
          <p className="text-xs text-muted-foreground">
            {t(item.reviewer_kind === "agent" ? "Reviewed by agent" : "Reviewed by admin")}
            {item.reviewer ? ` ${item.reviewer}` : ""} · {formatWhen(item.reviewed_at, language)}
          </p>
        )}
        {item.reject_reason && (
          <p className="rounded-md bg-clay/10 px-2.5 py-1.5 text-xs">
            {t("Reason")}: {item.reject_reason}
          </p>
        )}
        {onTakeDown && item.status === "active" && (
          <div className="pt-1">
            <Button type="button" size="sm" variant="outline" onClick={() => onTakeDown(item)}>
              <EyeOff aria-hidden />
              {t("Take down")}
            </Button>
          </div>
        )}
      </div>
    </li>
  );
}

export function AdminListingsTab({ status }: { status: "active" | "rejected" | "other" }) {
  const { t } = useLanguage();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [target, setTarget] = useState<AdminListingRow | null>(null);
  const list = useLiveResource(`admin-listings-${status}-${q}-${page}`, (signal) => adminApi.listings({ status, q, page }, signal));
  const onSearch = useCallback((v: string) => {
    setQ(v);
    setPage(1);
  }, []);

  async function submit(values: Record<string, string>) {
    if (!target) return;
    await adminApi.takeDown(target.listing_id, values.reason);
    setTarget(null);
    list.refresh();
    toast.success(t("Taken down. The farmer sees your reason and can send it for review again."));
  }

  return (
    <>
      <PagedList
        resource={list}
        onPage={setPage}
        empty="No listing here."
        filters={<SearchBox value={q} onChange={onSearch} placeholder="Search by crop or farmer" />}
      >
        {(items) => (
          <ul className="space-y-3">
            {items.map((item) => (
              <AdminListingCard key={item.listing_id} item={item} onTakeDown={setTarget} />
            ))}
          </ul>
        )}
      </PagedList>
      <ActionDialog
        open={target !== null}
        title="Take this listing down?"
        description={t("Buyers stop seeing it at once. Orders already placed are not affected. The farmer sees your reason.")}
        submitLabel="Take down"
        destructive
        fields={[{ name: "reason", label: "Reason (the farmer sees it)", kind: "textarea", min: 3 }]}
        onClose={() => setTarget(null)}
        onSubmit={submit}
      />
    </>
  );
}
