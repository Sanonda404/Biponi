// One application, reviewed by its district agent (or an admin). The server decides which
// actions are allowed now (`actions`) and refuses anything outside the agent's district; this
// page only lays the decision out. Approval is Biponi verification by the agent: the page says
// plainly that registration numbers were not confirmed with the issuing offices.
import { useState, type FormEvent } from "react";
import { useParams } from "react-router-dom";
import { AlertTriangle, Info, Loader2, MapPin, MessageSquarePlus, Phone, Shuffle } from "lucide-react";
import { useLanguage } from "../../components/language-context";
import { PageHeader } from "../../components/kit/PageHeader";
import { ErrorState, SkeletonRows } from "../../components/kit/States";
import { Fact } from "../../components/admin/AdminKit";
import { field } from "../../components/market-ui";
import { Button } from "../../components/ui/button";
import { DocumentGallery } from "../../components/verification/DocumentGallery";
import { VerificationHistory } from "../../components/verification/VerificationHistory";
import { SellerName, VerificationStatusPill } from "../../components/verification/SellerBadge";
import { useLiveResource } from "../../hooks/use-live-resource";
import { useApiResource } from "../../hooks/use-api-resource";
import { geographyApi } from "../../lib/registration-location";
import { formatDate, placeName } from "../../lib/marketplace-query";
import { formatBangladeshPhone } from "../../lib/phone";
import {
  ACTION_LABELS,
  FARM_TYPE_LABELS,
  REGISTRATIONS,
  STATUS_INFO,
  decisionNeeds,
  verificationBase,
  type DecisionAction,
  type RegistrationKind,
} from "../../lib/seller-verification";
import { verificationApi, type ApplicationDetail } from "../../lib/verification-api";
import { cn } from "../../lib/utils";
import type { ReviewScope } from "./VerificationQueuePage";

const errorText = (err: unknown) => (err instanceof Error ? err.message : "Something went wrong. Please try again.");

export function VerificationReviewPage({ scope }: { scope: ReviewScope }) {
  const { t } = useLanguage();
  const { userId = "" } = useParams();
  const detail = useLiveResource(`verification:${scope}:${userId}`, (signal) =>
    scope === "agent" ? verificationApi.agentDetail(userId, signal) : verificationApi.adminDetail(userId, signal),
  );
  const back = { to: verificationBase(scope), label: "Verification Management" };

  if (detail.state.status === "loading") {
    return (
      <Frame>
        <PageHeader back={back} title={t("Application")} />
        <SkeletonRows rows={4} rowClassName="h-28" />
      </Frame>
    );
  }
  if (detail.state.status === "error") {
    return (
      <Frame>
        <PageHeader back={back} title={t("Application")} />
        <ErrorState message={detail.state.error.message} onRetry={detail.reload} />
      </Frame>
    );
  }
  const data = detail.state.data;
  return (
    <Frame>
      <PageHeader
        back={back}
        eyebrow={t(data.seller_type === "farm" ? "Registered farm" : "Individual farmer")}
        title={data.seller_type === "farm" && data.farm_name ? data.farm_name : data.full_name}
        actions={<VerificationStatusPill status={data.status} className="text-sm" />}
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-6">
          <Profile data={data} />
          <Registrations data={data} />
          <Card title="Documents and photos">
            <DocumentGallery documents={data.documents_list} />
          </Card>
          <Card title="History">
            <VerificationHistory events={data.history} showNotes />
          </Card>
        </div>
        <aside className="space-y-6">
          <DecisionPanel scope={scope} data={data} onChange={detail.setData} />
          <NotePanel scope={scope} userId={data.user_id} onChange={detail.setData} />
          {scope === "admin" && <ReassignPanel data={data} onChange={detail.setData} />}
        </aside>
      </div>
    </Frame>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto max-w-6xl space-y-6 px-4 py-5 sm:px-6 sm:py-8 lg:px-8">{children}</div>;
}

function Card({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  const { t } = useLanguage();
  return (
    <section className={cn("space-y-3 rounded-xl border bg-card p-5", className)}>
      <h2 className="font-semibold">{t(title)}</h2>
      {children}
    </section>
  );
}

function Profile({ data }: { data: ApplicationDetail }) {
  const { t, language } = useLanguage();
  const pick = (en: string | null, bn: string | null) => (language === "bn" ? bn || en : en || bn) ?? "";
  const place = [
    pick(data.place.union_en, data.place.union_bn),
    pick(data.place.upazila_en, data.place.upazila_bn),
    pick(data.place.district_en, data.place.district_bn),
  ]
    .filter(Boolean)
    .join(", ");
  const isFarm = data.seller_type === "farm";
  const farmType = data.farm_type
    ? data.farm_type === "other" && data.farm_type_other
      ? data.farm_type_other
      : t(FARM_TYPE_LABELS[data.farm_type])
    : "—";
  return (
    <Card title="Applicant">
      <SellerName
        seller={{
          full_name: data.full_name,
          is_verified: data.is_verified,
          seller_type: data.seller_type,
          farm_name: data.farm_name,
          farm_type: data.farm_type,
        }}
      />
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" size="sm">
          <a href={`tel:${data.phone}`}>
            <Phone />
            {t(formatBangladeshPhone(data.phone))}
          </a>
        </Button>
        {place && (
          <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
            <MapPin className="size-4" aria-hidden />
            {place}
          </span>
        )}
      </div>
      <dl className="grid gap-3 sm:grid-cols-2">
        {isFarm && <Fact label="Farm name">{data.farm_name ?? "—"}</Fact>}
        {isFarm && <Fact label="Type of farm">{farmType}</Fact>}
        {isFarm && (
          <Fact label="Representative">
            {[data.full_name, data.representative_title].filter(Boolean).join(", ")}
          </Fact>
        )}
        <Fact label="Preferred language">{data.preferred_language === "en" ? "English" : "বাংলা"}</Fact>
        <Fact label="Land size (decimal)">{data.land_size_decimal != null ? t(String(data.land_size_decimal)) : "—"}</Fact>
        <Fact label="Member since">{data.member_since ? t(formatDate(data.member_since)) : "—"}</Fact>
        <Fact label="Product posts">{t(String(data.listings_total))}</Fact>
        <Fact label="Orders">{t(String(data.orders_total))}</Fact>
        {data.submitted_at && <Fact label="Submitted">{t(formatDate(data.submitted_at))}</Fact>}
      </dl>
      {isFarm && data.farm_address && (
        <div className="text-sm">
          <p className="text-xs text-muted-foreground">{t("Farm address")}</p>
          <p className="whitespace-pre-line font-medium">{data.farm_address}</p>
        </div>
      )}
      {data.main_crops.length > 0 && (
        <div className="text-sm">
          <p className="text-xs text-muted-foreground">{t("What do you produce?")}</p>
          <p className="font-medium">{data.main_crops.join(", ")}</p>
        </div>
      )}
      {data.farming_notes && (
        <div className="text-sm">
          <p className="text-xs text-muted-foreground">{t("Notes from the applicant")}</p>
          <p className="whitespace-pre-line">{data.farming_notes}</p>
        </div>
      )}
    </Card>
  );
}

function Registrations({ data }: { data: ApplicationDetail }) {
  const { t } = useLanguage();
  return (
    <Card title="Registrations">
      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        {t("Provided by the applicant. Biponi has not confirmed these numbers with the issuing offices: check the documents.")}
      </p>
      {data.registrations.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t(data.seller_type === "farm" ? "No registration given." : "No registration given. Individual farmers do not need one.")}
        </p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {data.registrations.map((r) => (
            <li key={r.registration_id} className="space-y-1 p-3 text-sm">
              <p className="flex flex-wrap items-center gap-2 font-medium">
                {t(REGISTRATIONS[r.kind as RegistrationKind]?.label ?? r.kind)}
                <span className="font-mono">{r.number}</span>
                {r.expired && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                    <AlertTriangle className="size-3" aria-hidden />
                    {t("Expired")}
                  </span>
                )}
              </p>
              <p className="text-xs text-muted-foreground">
                {r.issuing_authority && <>{t(r.issuing_authority)} · </>}
                {r.issued_on && (
                  <>
                    {t("Issued")} {t(formatDate(r.issued_on))}
                  </>
                )}
                {r.expires_on && (
                  <>
                    {" "}
                    · {t("Expires")} {t(formatDate(r.expires_on))}
                  </>
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function DecisionPanel({
  scope,
  data,
  onChange,
}: {
  scope: ReviewScope;
  data: ApplicationDetail;
  onChange: (next: ApplicationDetail) => void;
}) {
  const { t } = useLanguage();
  const [action, setAction] = useState<DecisionAction | null>(null);
  const [message, setMessage] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  const needs = action ? decisionNeeds(action, scope) : { message: false, reason: false };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!action || busy) return;
    if (needs.message && !message.trim()) return setError("Write a message to the applicant.");
    if (needs.reason && !note.trim() && !message.trim()) return setError("Give a reason: an admin decision is recorded in the audit log.");
    setBusy(true);
    setError("");
    try {
      const body = { action, message: message.trim() || null, note: note.trim() || null };
      const next =
        scope === "agent"
          ? await verificationApi.agentDecide(data.user_id, body)
          : await verificationApi.adminDecide(data.user_id, body);
      onChange(next);
      setDone(STATUS_INFO[next.status].label);
      setAction(null);
      setMessage("");
      setNote("");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const tone = (a: DecisionAction) =>
    a === "approve" || a === "reinstate" ? "default" : a === "reject" || a === "suspend" ? "destructive" : "outline";

  return (
    <Card title="Decision">
      {data.actions.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("No decision is open for this application now.")}</p>
      ) : (
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("Choose a decision")}>
          {data.actions.map((a) => (
            <Button
              key={a}
              type="button"
              size="sm"
              variant={action === a ? tone(a) : "outline"}
              aria-pressed={action === a}
              onClick={() => {
                setAction(action === a ? null : a);
                setError("");
                setDone("");
              }}
            >
              {t(ACTION_LABELS[a])}
            </Button>
          ))}
        </div>
      )}
      {action && (
        <form onSubmit={submit} className="space-y-3" noValidate>
          {action === "approve" && (
            <p className="rounded-lg bg-secondary/60 p-3 text-xs text-secondary-foreground">
              {t(
                data.seller_type === "farm"
                  ? "Approving gives this farm the Verified Farm badge. It means you checked the farm. It is not a government certification."
                  : "Approving gives this farmer the Verified Farmer badge. It means you checked the farmer's identity and farming.",
              )}
            </p>
          )}
          <label className="block text-xs font-medium">
            {t("Message to the applicant")}{" "}
            {needs.message ? <span className="text-destructive">*</span> : <span className="font-normal text-muted-foreground">({t("Optional")})</span>}
            <textarea
              rows={3}
              maxLength={1000}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={t(action === "request_info" ? "What should they add or correct?" : action === "reject" ? "Why the application cannot be approved" : "")}
              className={`${field} mt-1`}
            />
          </label>
          <label className="block text-xs font-medium">
            {t(scope === "admin" ? "Reason (recorded in the audit log)" : "Internal note")}{" "}
            {needs.reason ? <span className="text-destructive">*</span> : <span className="font-normal text-muted-foreground">({t("Optional")})</span>}
            <textarea
              rows={2}
              maxLength={2000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className={`${field} mt-1`}
            />
            <span className="mt-1 block font-normal text-muted-foreground">{t("The applicant does not see internal notes.")}</span>
          </label>
          {error && (
            <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {t(error)}
            </p>
          )}
          <Button type="submit" disabled={busy} variant={tone(action)} className="w-full">
            {busy && <Loader2 className="animate-spin" />}
            {t("Confirm")}: {t(ACTION_LABELS[action])}
          </Button>
        </form>
      )}
      {done && (
        <p role="status" className="rounded-md bg-primary/10 px-3 py-2 text-sm text-primary">
          {t("Saved. New status:")} {t(done)}
        </p>
      )}
    </Card>
  );
}

function NotePanel({
  scope,
  userId,
  onChange,
}: {
  scope: ReviewScope;
  userId: string;
  onChange: (next: ApplicationDetail) => void;
}) {
  const { t } = useLanguage();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !note.trim()) return;
    setBusy(true);
    setError("");
    try {
      onChange(
        scope === "agent"
          ? await verificationApi.agentNote(userId, note.trim())
          : await verificationApi.adminNote(userId, note.trim()),
      );
      setNote("");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Internal note">
      <form onSubmit={submit} className="space-y-2" noValidate>
        <label className="block text-xs font-medium">
          <span className="sr-only">{t("Internal note")}</span>
          <textarea
            rows={3}
            maxLength={2000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t("e.g. Visited the farm on Monday; the shed matches the photos.")}
            className={field}
          />
        </label>
        <p className="text-xs text-muted-foreground">{t("The applicant does not see internal notes.")}</p>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {t(error)}
          </p>
        )}
        <Button type="submit" size="sm" variant="outline" disabled={busy || !note.trim()}>
          {busy ? <Loader2 className="animate-spin" /> : <MessageSquarePlus />}
          {t("Add note")}
        </Button>
      </form>
    </Card>
  );
}

function ReassignPanel({ data, onChange }: { data: ApplicationDetail; onChange: (next: ApplicationDetail) => void }) {
  const { t, language } = useLanguage();
  const districts = useApiResource("verification-districts", (signal) => geographyApi.hierarchy(null, null, signal));
  const [district, setDistrict] = useState<string>(data.review_district_id ? String(data.review_district_id) : "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (reason.trim().length < 3) return setError("Give a reason: an admin decision is recorded in the audit log.");
    setBusy(true);
    setError("");
    try {
      onChange(await verificationApi.adminReassign(data.user_id, district ? Number(district) : null, reason.trim()));
      setReason("");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const home = [data.place.district_en, data.place.district_bn].some(Boolean)
    ? language === "bn"
      ? data.place.district_bn || data.place.district_en
      : data.place.district_en || data.place.district_bn
    : null;
  return (
    <Card title="Reviewing district">
      <p className="text-sm text-muted-foreground">
        {t("Now reviewed in")}: <span className="font-medium text-foreground">{data.reviewing_district_en ?? home ?? "—"}</span>
      </p>
      <form onSubmit={submit} className="space-y-2" noValidate>
        <label className="block text-xs font-medium">
          {t("Move the review to")}
          <select value={district} onChange={(e) => setDistrict(e.target.value)} className={`${field} mt-1`}>
            <option value="">
              {t("Home district")}
              {home ? ` (${home})` : ""}
            </option>
            {districts.state.status === "success" &&
              districts.state.data.districts.map((d) => (
                <option key={d.id} value={d.id}>
                  {placeName(d, language)}
                </option>
              ))}
          </select>
        </label>
        <label className="block text-xs font-medium">
          {t("Reason (recorded in the audit log)")} <span className="text-destructive">*</span>
          <input maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} className={`${field} mt-1`} />
        </label>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {t(error)}
          </p>
        )}
        <Button type="submit" size="sm" variant="outline" disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : <Shuffle />}
          {t("Reassign")}
        </Button>
      </form>
    </Card>
  );
}
