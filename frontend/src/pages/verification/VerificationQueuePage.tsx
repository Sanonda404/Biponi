// Verification Management: the applications a district agent (their own district only, enforced
// by the server) or an admin (every district) can review. Tabs, filters and the page live in
// the URL, so a link to "pending farms in Sherpur" can be shared or bookmarked.
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, ChevronRight, FileText, MapPin, RefreshCw, ShieldCheck } from "lucide-react";
import { useLanguage } from "../../components/language-context";
import { PageHeader } from "../../components/kit/PageHeader";
import { HScroller } from "../../components/kit/HScroller";
import { EmptyState, ErrorState, SkeletonRows } from "../../components/kit/States";
import { SearchBox } from "../../components/admin/AdminKit";
import { PaginationBar } from "../../components/buyer/PaginationBar";
import { field } from "../../components/market-ui";
import { Button } from "../../components/ui/button";
import { SellerName, VerificationStatusPill } from "../../components/verification/SellerBadge";
import { useApiResource } from "../../hooks/use-api-resource";
import { districtAgentApi } from "../../api/districtAgentApi";
import { geographyApi, type GeographyHierarchy } from "../../lib/registration-location";
import { formatDate, placeName } from "../../lib/marketplace-query";
import { FARM_TYPES, QUEUE_TABS, queueTab, verificationBase, type FarmType } from "../../lib/seller-verification";
import { verificationApi, type ApplicationSummary, type QueueParams } from "../../lib/verification-api";
import { cn } from "../../lib/utils";

export type ReviewScope = "agent" | "admin";

const positive = (value: string | null) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
};

export function VerificationQueuePage({ scope }: { scope: ReviewScope }) {
  const { t, language } = useLanguage();
  const [params, setParams] = useSearchParams();
  const tab = queueTab(params.get("tab"));
  const farmType = FARM_TYPES.some((f) => f.value === params.get("farm_type")) ? (params.get("farm_type") as FarmType) : null;
  const districtId = scope === "admin" ? positive(params.get("district")) : null;
  const upazilaId = positive(params.get("upazila"));
  const q = (params.get("q") ?? "").slice(0, 80);
  const page = positive(params.get("page")) ?? 1;

  const query: QueueParams = {
    status: tab.status,
    seller_type: farmType ? "farm" : tab.seller_type,
    farm_type: farmType,
    district_id: districtId,
    upazila_id: upazilaId,
    q: q || null,
    page,
    page_size: 20,
  };
  const key = JSON.stringify(query);
  const list = useApiResource(`verifications:${scope}:${key}`, (signal) =>
    scope === "agent" ? verificationApi.agentQueue(query, signal) : verificationApi.adminQueue(query, signal),
  );

  // Places for the filters: the agent's own district's upazilas, or (admin) every district.
  const geography = useApiResource<{ district: number | null; lists: GeographyHierarchy }>(
    `verification-geo:${scope}:${districtId}`,
    async (signal) => {
      const district = scope === "agent" ? (await districtAgentApi.getMe()).district_id : districtId;
      return { district, lists: await geographyApi.hierarchy(district, null, signal) };
    },
  );
  const geo = geography.state.status === "success" ? geography.state.data : null;
  const lists = geo?.lists ?? null;
  const upazilas = geo && geo.district !== null ? geo.lists.upazilas.filter((u) => u.district_id === geo.district) : [];

  function update(next: Record<string, string | null>, keepPage = false) {
    const merged = new URLSearchParams(params);
    for (const [name, value] of Object.entries(next)) {
      if (value === null || value === "") merged.delete(name);
      else merged.set(name, value);
    }
    if (!keepPage) merged.delete("page");
    setParams(merged, { replace: true });
  }

  const base = verificationBase(scope);
  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-5 sm:px-6 sm:py-8 lg:px-8">
      <PageHeader
        eyebrow={t(scope === "agent" ? "District agent" : "Admin")}
        title={t("Verification Management")}
        description={t(
          scope === "agent"
            ? "Individual farmers and registered farms in your district waiting for your check."
            : "Farmer and farm verification in every district: review, override, reassign and suspend.",
        )}
        actions={
          <Button type="button" variant="outline" size="sm" onClick={list.reload}>
            <RefreshCw aria-hidden />
            {t("Refresh")}
          </Button>
        }
      />

      <HScroller label={t("Application lists")}>
        {QUEUE_TABS.map((option) => {
          const active = option.id === tab.id;
          return (
            <button
              key={option.id}
              type="button"
              aria-pressed={active}
              onClick={() => update({ tab: option.id === QUEUE_TABS[0].id ? null : option.id })}
              className={cn(
                "inline-flex h-9 shrink-0 items-center rounded-full border px-3.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11",
                active ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted",
              )}
            >
              {t(option.label)}
            </button>
          );
        })}
      </HScroller>

      <div className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2 lg:col-span-1">
          <SearchBox value={q} onChange={(value) => update({ q: value.trim() || null })} placeholder="Name, farm or phone" />
        </div>
        <label className="block text-xs font-medium">
          {t("Type of farm")}
          <select
            value={farmType ?? ""}
            onChange={(e) => update({ farm_type: e.target.value || null })}
            className={`${field} mt-1`}
          >
            <option value="">{t("All types")}</option>
            {FARM_TYPES.map((type) => (
              <option key={type.value} value={type.value}>
                {t(type.label)}
              </option>
            ))}
          </select>
        </label>
        {scope === "admin" && (
          <label className="block text-xs font-medium">
            {t("District")}
            <select
              value={districtId ?? ""}
              onChange={(e) => update({ district: e.target.value || null, upazila: null })}
              className={`${field} mt-1`}
            >
              <option value="">{t("All districts")}</option>
              {(lists?.districts ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {placeName(d, language)}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="block text-xs font-medium">
          {t("Upazila")}
          <select
            value={upazilaId ?? ""}
            disabled={upazilas.length === 0}
            onChange={(e) => update({ upazila: e.target.value || null })}
            className={`${field} mt-1`}
          >
            <option value="">{t("All upazilas")}</option>
            {upazilas.map((u) => (
              <option key={u.id} value={u.id}>
                {placeName(u, language)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {list.state.status === "loading" && <SkeletonRows rows={5} rowClassName="h-20" />}
      {list.state.status === "error" && <ErrorState message={list.state.error.message} onRetry={list.reload} />}
      {list.state.status === "success" &&
        (list.state.data.items.length === 0 ? (
          <EmptyState
            icon={<ShieldCheck className="size-8" />}
            title="No applications here"
            body="Try another list or clear the filters."
          />
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {t(String(list.state.data.total))} {t("applications")}
            </p>
            <ul className="space-y-3">
              {list.state.data.items.map((item) => (
                <li key={item.user_id}>
                  <ApplicationRow item={item} to={`${base}/${item.user_id}`} scope={scope} />
                </li>
              ))}
            </ul>
            <PaginationBar
              page={list.state.data.page}
              pages={Math.max(1, Math.ceil(list.state.data.total / list.state.data.page_size))}
              pageSize={list.state.data.page_size}
              total={list.state.data.total}
              onPage={(next) => update({ page: next > 1 ? String(next) : null }, true)}
            />
          </div>
        ))}
    </div>
  );
}

function ApplicationRow({ item, to, scope }: { item: ApplicationSummary; to: string; scope: ReviewScope }) {
  const { t, language } = useLanguage();
  const place = [
    language === "bn" ? item.place.union_bn || item.place.union_en : item.place.union_en || item.place.union_bn,
    language === "bn" ? item.place.upazila_bn || item.place.upazila_en : item.place.upazila_en || item.place.upazila_bn,
    language === "bn" ? item.place.district_bn || item.place.district_en : item.place.district_en || item.place.district_bn,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <Link
      to={to}
      className="flex items-center gap-3 rounded-xl border bg-card p-4 transition-colors hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <SellerName
            seller={{
              full_name: item.full_name,
              is_verified: item.is_verified,
              seller_type: item.seller_type,
              farm_name: item.farm_name,
              farm_type: item.farm_type,
            }}
          />
          <VerificationStatusPill status={item.status} />
        </div>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {place && (
            <span className="inline-flex items-center gap-1">
              <MapPin className="size-3.5" aria-hidden />
              {place}
            </span>
          )}
          {item.submitted_at && (
            <span>
              {t("Submitted")} {t(formatDate(item.submitted_at))}
            </span>
          )}
          <span className="inline-flex items-center gap-1">
            <FileText className="size-3.5" aria-hidden />
            {t(String(item.documents))} {t("documents")}
          </span>
          {item.expired_registrations > 0 && (
            <span className="inline-flex items-center gap-1 text-amber-800 dark:text-amber-300">
              <AlertTriangle className="size-3.5" aria-hidden />
              {t("Expired registration")}
            </span>
          )}
          {scope === "admin" && item.review_district_id !== null && item.reviewing_district_en && (
            <span>
              {t("Reviewed in")} {item.reviewing_district_en}
            </span>
          )}
        </p>
      </div>
      <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  );
}
