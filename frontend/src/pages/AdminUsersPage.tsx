// /admin/users — every account: search and filter, a detail panel with history, and the
// audited decisions (suspend / reactivate with a reason, identity verification). Nothing is
// deleted; financial history stays. The server refuses self-suspension and the last admin.
import { useCallback, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { BadgeCheck, Ban, RotateCcw, ShieldOff, UserRound } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "../components/language-context";
import { AdminFrame, DetailPanel, Fact, Pill, SearchBox, Section } from "../components/admin/AdminKit";
import { ActionDialog } from "../components/finance/ActionDialog";
import { Filters, PagedList } from "../components/finance/FinanceKit";
import { ErrorState, SkeletonRows } from "../components/kit/States";
import { Button } from "../components/ui/button";
import { useLiveResource } from "../hooks/use-live-resource";
import { adminApi, humanize, pickName, taka, type AdminUserDetail, type AdminUserRow, formatDay, formatWhen, toneOf } from "../lib/admin-api";

const ROLES = [
  { value: null, label: "All roles" },
  { value: "farmer", label: "Farmers" },
  { value: "buyer", label: "Buyers" },
  { value: "driver", label: "Drivers" },
  { value: "admin", label: "Admins" },
] as const;

const STATUSES = [
  { value: null, label: "Any status" },
  { value: "active", label: "Active" },
  { value: "suspended", label: "Suspended" },
] as const;

type Pending = { kind: "suspend" | "reactivate" | "verify" | "unverify"; user: AdminUserDetail } | null;

export function UserRowItem({ user, onOpen }: { user: AdminUserRow; onOpen: (id: string) => void }) {
  const { t, language } = useLanguage();
  const place = [pickName(language, user.upazila_en, user.upazila_bn), pickName(language, user.district_en, user.district_bn)]
    .filter(Boolean)
    .join(", ");
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(user.user_id)}
        className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border bg-card p-3 text-left transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-4"
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <UserRound className="size-4" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5 font-semibold">
            {user.full_name}
            {user.is_verified && <BadgeCheck className="size-4 text-primary" aria-label={t("Verified")} />}
          </span>
          <span className="block truncate text-xs text-muted-foreground tabular">
            {user.phone}
            {place && ` · ${place}`}
          </span>
        </span>
        <span className="flex flex-wrap gap-1.5">
          <Pill tone="info">{t(humanize(user.role))}</Pill>
          {user.driver_status && <Pill tone={toneOf(user.driver_status)}>{t(humanize(user.driver_status))}</Pill>}
          <Pill tone={toneOf(user.account_status)}>{t(humanize(user.account_status))}</Pill>
        </span>
      </button>
    </li>
  );
}

function UserDetail({ user, onAction }: { user: AdminUserDetail; onAction: (p: Pending) => void }) {
  const { t, language } = useLanguage();
  const profile = Object.entries(user.profile).filter(([, v]) => v !== null && v !== "" && !(Array.isArray(v) && !v.length));
  return (
    <>
      <div className="flex flex-wrap gap-1.5">
        <Pill tone="info">{t(humanize(user.role))}</Pill>
        <Pill tone={toneOf(user.account_status)}>{t(humanize(user.account_status))}</Pill>
        <Pill tone={user.is_verified ? "good" : "muted"}>{t(user.is_verified ? "Identity verified" : "Identity not verified")}</Pill>
        {user.is_agent && <Pill tone="info">{t("District agent")}</Pill>}
      </div>
      {user.account_status === "suspended" && (
        <p className="rounded-lg border border-clay/30 bg-clay/10 p-3 text-sm">
          <span className="font-semibold">{t("Suspended")}</span> {formatWhen(user.suspended_at, language)}
          <br />
          {t("Reason")}: {user.suspension_reason}
        </p>
      )}
      <dl className="grid grid-cols-2 gap-3">
        <Fact label="Phone">{user.phone}</Fact>
        <Fact label="Joined">{formatDay(user.created_at, language)}</Fact>
        <Fact label="Place">{[pickName(language, user.upazila_en, user.upazila_bn), pickName(language, user.district_en, user.district_bn)].filter(Boolean).join(", ") || "—"}</Fact>
        <Fact label="Rating">{user.avg_rating ? `${user.avg_rating} / 5 (${t(String(user.reviews_received))})` : t("No reviews yet")}</Fact>
        <Fact label="Orders as buyer">{t(String(user.orders_as_buyer))} · {taka(user.bought_amount)}</Fact>
        <Fact label="Orders as farmer">{t(String(user.orders_as_farmer))} · {taka(user.sold_amount)}</Fact>
        <Fact label="Listings">{t(String(user.listings_total))}</Fact>
        <Fact label="Deliveries completed">{t(String(user.deliveries_completed))}</Fact>
        <Fact label="Owes (baki)">{taka(user.outstanding_as_buyer)}</Fact>
        <Fact label="To receive (baki)">{taka(user.receivable_as_farmer)}</Fact>
      </dl>
      {(user.community_badges.length > 0 || user.verified_badges.length > 0) && (
        <Section title="Badges">
          <div className="flex flex-wrap gap-1.5">
            {[...user.verified_badges, ...user.community_badges].map((b) => (
              <Pill key={b} tone="good">{t(humanize(b))}</Pill>
            ))}
          </div>
        </Section>
      )}
      {profile.length > 0 && (
        <Section title="Profile">
          <dl className="grid grid-cols-2 gap-3">
            {profile.map(([k, v]) => (
              <Fact key={k} label={humanize(k)}>{Array.isArray(v) ? v.join(", ") : t(humanize(String(v)))}</Fact>
            ))}
          </dl>
        </Section>
      )}
      <Section title="Decisions">
        <div className="flex flex-wrap gap-2">
          {user.account_status === "active" ? (
            <Button type="button" size="sm" variant="destructive" disabled={user.is_self} onClick={() => onAction({ kind: "suspend", user })}>
              <Ban aria-hidden />
              {t("Suspend account")}
            </Button>
          ) : (
            <Button type="button" size="sm" onClick={() => onAction({ kind: "reactivate", user })}>
              <RotateCcw aria-hidden />
              {t("Reactivate account")}
            </Button>
          )}
          {user.is_verified ? (
            <Button type="button" size="sm" variant="outline" onClick={() => onAction({ kind: "unverify", user })}>
              <ShieldOff aria-hidden />
              {t("Remove identity verification")}
            </Button>
          ) : (
            <Button type="button" size="sm" variant="outline" onClick={() => onAction({ kind: "verify", user })}>
              <BadgeCheck aria-hidden />
              {t("Mark identity verified")}
            </Button>
          )}
        </div>
        {user.is_self && <p className="text-xs text-muted-foreground">{t("You cannot suspend your own account.")}</p>}
      </Section>
      <Section title="Recent orders">
        {user.recent_orders.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("No orders yet.")}</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {user.recent_orders.map((o) => (
              <li key={o.order_id} className="flex items-center justify-between gap-2 p-2.5 text-sm">
                <span className="min-w-0">
                  <span className="font-medium">{pickName(language, o.crop_en, o.crop_bn) || t("Order")}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {t(o.role === "buyer" ? "Bought from" : "Sold to")} {o.counterparty} · {formatDay(o.confirmed_at, language)}
                  </span>
                </span>
                <span className="text-right">
                  <span className="block tabular">{taka(o.total_amount)}</span>
                  <Pill tone={toneOf(o.status)}>{t(humanize(o.status))}</Pill>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Audit trail">
        {user.audit.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("No admin decision about this account yet.")}</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {user.audit.map((a) => (
              <li key={a.audit_id} className="rounded-lg border p-2.5">
                <span className="font-medium">{t(humanize(a.action.replace(".", " ")))}</span>
                <span className="block text-xs text-muted-foreground">
                  {a.actor_name} · {formatWhen(a.created_at, language)}
                </span>
                {typeof a.detail.reason === "string" && <span className="block text-xs">{t("Reason")}: {a.detail.reason}</span>}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}

const DIALOG: Record<NonNullable<Pending>["kind"], { title: string; submit: string; destructive?: boolean; body: string }> = {
  suspend: { title: "Suspend this account?", submit: "Suspend", destructive: true, body: "They keep their orders, payments and reviews but cannot use Biponi until reactivated. They see your reason." },
  reactivate: { title: "Reactivate this account?", submit: "Reactivate", body: "They can use Biponi again at once." },
  verify: { title: "Mark identity verified?", submit: "Mark verified", body: "Only after checking their identity document. This does not change their ratings or badges." },
  unverify: { title: "Remove identity verification?", submit: "Remove", destructive: true, body: "Their ratings and badges stay as they are." },
};

export function AdminUsersPage() {
  const { t } = useLanguage();
  const [params, setParams] = useSearchParams();
  const role = params.get("role");
  const status = params.get("status");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);

  const setFilter = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
    setPage(1);
  };
  const onSearch = useCallback((v: string) => {
    setQ(v);
    setPage(1);
  }, []);

  const list = useLiveResource(`admin-users-${role}-${status}-${q}-${page}`, (signal) =>
    adminApi.users({ role: role ?? undefined, status: status ?? undefined, q, page }, signal),
  );
  const detail = useLiveResource(openId ? `admin-user-${openId}` : null, (signal) => adminApi.user(openId!, signal));

  async function submit(values: Record<string, string>) {
    if (!pending) return;
    const { kind, user } = pending;
    const reason = values.reason;
    const updated =
      kind === "suspend" ? await adminApi.suspend(user.user_id, reason)
      : kind === "reactivate" ? await adminApi.reactivate(user.user_id, reason)
      : await adminApi.verify(user.user_id, kind === "verify", reason);
    detail.setData(updated);
    list.refresh();
    setPending(null);
    toast.success(t("Saved. The decision is in the audit trail."));
  }

  return (
    <AdminFrame title="Users" description="Search every account, open its history and record decisions with a reason.">
      <PagedList
        resource={list}
        onPage={setPage}
        empty="No account matches these filters."
        filters={
          <div className="space-y-3">
            <SearchBox value={q} onChange={onSearch} placeholder="Search by name or phone" />
            <Filters options={ROLES} value={role} onChange={(v) => setFilter("role", v)} />
            <Filters options={STATUSES} value={status} onChange={(v) => setFilter("status", v)} />
          </div>
        }
      >
        {(items) => (
          <ul className="space-y-2">
            {items.map((u) => (
              <UserRowItem key={u.user_id} user={u} onOpen={setOpenId} />
            ))}
          </ul>
        )}
      </PagedList>

      <DetailPanel
        open={openId !== null}
        onClose={() => setOpenId(null)}
        title={detail.state.status === "success" ? detail.state.data.full_name : t("Account")}
      >
        {detail.state.status === "loading" ? (
          <SkeletonRows rows={4} />
        ) : detail.state.status === "error" ? (
          <ErrorState message={detail.state.error.message} onRetry={detail.reload} />
        ) : (
          <UserDetail user={detail.state.data} onAction={setPending} />
        )}
      </DetailPanel>

      <ActionDialog
        open={pending !== null}
        title={pending ? DIALOG[pending.kind].title : ""}
        description={pending ? `${pending.user.full_name}: ${t(DIALOG[pending.kind].body)}` : undefined}
        submitLabel={pending ? DIALOG[pending.kind].submit : ""}
        destructive={pending ? DIALOG[pending.kind].destructive : false}
        fields={[{ name: "reason", label: "Reason (kept in the audit trail)", kind: "textarea", min: 3 }]}
        onClose={() => setPending(null)}
        onSubmit={submit}
      />
    </AdminFrame>
  );
}
