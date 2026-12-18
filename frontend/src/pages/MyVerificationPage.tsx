import { useEffect, useRef, useState, type FormEvent } from "react";
import { Loader2, Lock, Save, Send, ShieldCheck, Upload, Warehouse } from "lucide-react";
import { Button } from "../components/ui/button";
import { useLanguage } from "../components/language-context";
import { field } from "../components/market-ui";
import { ErrorNotice } from "../components/buyer/ListingResults";
import { TradePageFrame } from "../components/trade/TradePageFrame";
import { FarmDetailsFields } from "../components/registration/FarmDetailsFields";
import { RegistrationRowsEditor } from "../components/registration/RegistrationRowsEditor";
import { DocumentGallery } from "../components/verification/DocumentGallery";
import { VerificationHistory } from "../components/verification/VerificationHistory";
import { SellerName, VerificationStatusPill } from "../components/verification/SellerBadge";
import { Skeleton } from "../components/ui/skeleton";
import { useAuth } from "../hooks/use-auth";
import { useLiveResource } from "../hooks/use-live-resource";
import {
  DOCUMENT_KINDS,
  EMPTY_FARM,
  STATUS_INFO,
  cleanRegistrations,
  documentFileError,
  farmError,
  farmPayload,
  suggestedRegistrations,
  emptyRegistration,
  type DocumentKind,
  type FarmDraft,
  type RegistrationDraft,
  type RegistrationKind,
} from "../lib/seller-verification";
import { verificationApi, type DocumentOut, type MyVerification, type RegistrationOut } from "../lib/verification-api";

const toDrafts = (rows: RegistrationOut[]): RegistrationDraft[] =>
  rows.map((r) => ({
    kind: r.kind as RegistrationKind,
    number: r.number,
    issuing_authority: r.issuing_authority ?? "",
    issued_on: r.issued_on ?? "",
    expires_on: r.expires_on ?? "",
  }));

const toFarm = (data: MyVerification): FarmDraft => ({
  farm_name: data.farm_name ?? "",
  farm_type: data.farm_type,
  farm_type_other: data.farm_type_other ?? "",
  farm_address: data.farm_address ?? "",
  representative_title: data.representative_title ?? "",
});

const errorText = (err: unknown) => (err instanceof Error ? err.message : "Something went wrong. Please try again.");

/**
 * A farmer's own verification: status and the agent's message, the details the agent checks,
 * documents, sending again after a rejection or an information request, and changing an
 * individual account into a registered farm (listings, orders and reviews stay).
 */
export function MyVerificationPage() {
  const { t } = useLanguage();
  const { state } = useAuth();
  const res = useLiveResource("my-verification", (signal) => verificationApi.mine(signal));

  if (res.state.status === "loading") {
    return (
      <TradePageFrame title="My verification">
        <div role="status" aria-label={t("Loading…")} className="space-y-3">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      </TradePageFrame>
    );
  }
  if (res.state.status === "error") {
    return (
      <TradePageFrame title="My verification">
        <ErrorNotice error={res.state.error} onRetry={res.reload} title="Could not load your verification" />
      </TradePageFrame>
    );
  }
  const data = res.state.data;
  const fullName = state.status === "authenticated" ? state.user.full_name : "";
  return (
    <TradePageFrame
      title="My verification"
      description="Your district agent checks your details. When they approve, buyers see your verified badge."
    >
      <VerificationBody data={data} fullName={fullName} onChange={res.setData} />
    </TradePageFrame>
  );
}

function VerificationBody({
  data,
  fullName,
  onChange,
}: {
  data: MyVerification;
  fullName: string;
  onChange: (next: MyVerification) => void;
}) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const info = STATUS_INFO[data.status];
  const isFarm = data.seller_type === "farm";

  async function act(run: () => Promise<MyVerification>, done: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      onChange(await run());
      setNotice(done);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="space-y-6">
        <section className="space-y-3 rounded-xl border bg-card p-5" aria-labelledby="verification-status">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="verification-status" className="flex items-center gap-2 font-semibold">
              <ShieldCheck className="size-5 text-primary" aria-hidden />
              {t(isFarm ? "Registered farm" : "Individual farmer")}
            </h2>
            <VerificationStatusPill status={data.status} />
          </div>
          <p className="text-sm text-muted-foreground">{t(info.help)}</p>
          {data.message && (data.status === "info_required" || data.status === "rejected" || data.status === "suspended") && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
              <p className="font-semibold">{t("Message from your district agent")}</p>
              <p className="mt-1 whitespace-pre-line">{data.message}</p>
            </div>
          )}
          {data.can_resubmit && (
            <Button
              disabled={busy}
              onClick={() => void act(() => verificationApi.resubmit(), "Sent to your district agent again.")}
            >
              {busy ? <Loader2 className="animate-spin" /> : <Send />}
              {t("Send for verification again")}
            </Button>
          )}
          {error && (
            <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {t(error)}
            </p>
          )}
          {notice && (
            <p role="status" className="rounded-md bg-primary/10 px-3 py-2 text-sm text-primary">
              {t(notice)}
            </p>
          )}
        </section>

        <DetailsForm data={data} onSaved={onChange} />
        <DocumentsSection data={data} onChange={onChange} />
        {data.can_upgrade && !isFarm && <UpgradeSection onDone={onChange} />}
      </div>

      <aside className="space-y-6">
        <section className="space-y-2 rounded-xl border bg-card p-5">
          <h2 className="text-sm font-semibold">{t("How buyers see you")}</h2>
          <SellerName
            seller={{
              full_name: fullName,
              is_verified: data.is_verified,
              seller_type: data.seller_type,
              farm_name: data.farm_name,
              farm_type: data.farm_type,
            }}
          />
          {!data.is_verified && (
            <p className="text-xs text-muted-foreground">
              {t("The badge appears once your district agent approves your account.")}
            </p>
          )}
        </section>
        <section className="space-y-3 rounded-xl border bg-card p-5">
          <h2 className="text-sm font-semibold">{t("History")}</h2>
          <VerificationHistory events={data.history} />
        </section>
      </aside>
    </div>
  );
}

function DetailsForm({ data, onSaved }: { data: MyVerification; onSaved: (next: MyVerification) => void }) {
  const { t } = useLanguage();
  const isFarm = data.seller_type === "farm";
  const [farm, setFarm] = useState<FarmDraft>(() => toFarm(data));
  const [rows, setRows] = useState<RegistrationDraft[]>(() => toDrafts(data.registrations));
  const [notes, setNotes] = useState(data.farming_notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  // A change from elsewhere on the page (resubmit, upgrade) brings fresh details.
  const version = `${data.seller_type}-${data.status}-${data.registrations.length}`;
  const seen = useRef(version);
  useEffect(() => {
    if (seen.current === version) return;
    seen.current = version;
    setFarm(toFarm(data));
    setRows(toDrafts(data.registrations));
    setNotes(data.farming_notes ?? "");
  }, [version, data]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy || !data.can_edit) return;
    if (isFarm) {
      const problem = farmError(farm);
      if (problem) return setError(problem);
    }
    const cleaned = cleanRegistrations(rows, data.seller_type, isFarm ? farm.farm_type : null);
    if (cleaned.error) return setError(cleaned.error);
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      const next = await verificationApi.update({
        seller_type: data.seller_type,
        farm: isFarm ? farmPayload(farm) : null,
        registrations: cleaned.registrations,
        farming_notes: notes.trim() || null,
      });
      seen.current = `${next.seller_type}-${next.status}-${next.registrations.length}`;
      setRows(toDrafts(next.registrations));
      onSaved(next);
      setSaved(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const locked = !data.can_edit;
  return (
    <form onSubmit={save} className="space-y-5 rounded-xl border bg-card p-5" noValidate>
      <h2 className="font-semibold">{t(isFarm ? "Farm and registration details" : "Your registration details")}</h2>
      {locked && (
        <p className="flex items-start gap-2 rounded-lg bg-muted p-3 text-sm">
          <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t(
            data.status === "verified"
              ? "Your details are verified and locked. To change them, ask your district agent."
              : "Your details are locked while your district agent reviews them.",
          )}
        </p>
      )}
      {isFarm && <FarmDetailsFields value={farm} onChange={setFarm} disabled={locked || busy} />}
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t("Registrations")}</h3>
        <p className="text-xs text-muted-foreground">
          {t("Numbers you provide. Biponi does not confirm them with the issuing office.")}
        </p>
        <RegistrationRowsEditor
          rows={rows}
          onChange={(next) => {
            setRows(next);
            setSaved(false);
          }}
          sellerType={data.seller_type}
          farmType={isFarm ? farm.farm_type : null}
          disabled={locked || busy}
        />
      </div>
      <label className="block text-xs font-medium">
        {t("Notes for your district agent")}
        <textarea
          rows={3}
          maxLength={2000}
          disabled={locked || busy}
          value={notes}
          onChange={(e) => {
            setNotes(e.target.value);
            setSaved(false);
          }}
          className={`${field} mt-1`}
        />
      </label>
      {error && (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {t(error)}
        </p>
      )}
      {saved && (
        <p role="status" className="text-sm text-primary">
          {t("Details saved.")}
        </p>
      )}
      {!locked && (
        <Button type="submit" disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : <Save />}
          {t("Save details")}
        </Button>
      )}
    </form>
  );
}

function DocumentsSection({ data, onChange }: { data: MyVerification; onChange: (next: MyVerification) => void }) {
  const { t } = useLanguage();
  const input = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<DocumentKind>(data.seller_type === "farm" ? "certificate" : "farm_photo");
  const [progress, setProgress] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const full = data.documents.length >= data.max_documents;

  async function upload(file: File | undefined) {
    if (input.current) input.current.value = "";
    if (!file) return;
    const problem = documentFileError(file);
    if (problem) return setError(problem);
    setError("");
    setProgress(0);
    try {
      onChange(await verificationApi.upload(file, kind, null, { onProgress: setProgress }));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setProgress(null);
    }
  }

  async function remove(doc: DocumentOut) {
    if (!window.confirm(t("Remove this document?"))) return;
    setBusyId(doc.document_id);
    setError("");
    try {
      onChange(await verificationApi.removeDocument(doc.document_id));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="space-y-4 rounded-xl border bg-card p-5" aria-labelledby="my-documents">
      <div>
        <h2 id="my-documents" className="font-semibold">
          {t("Documents")}
        </h2>
        <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Lock className="size-3.5" aria-hidden />
          {t("Documents are private. Only your district agent and Biponi administrators can open them.")}
        </p>
      </div>
      <DocumentGallery documents={data.documents} onRemove={data.can_edit ? remove : undefined} busyId={busyId} />
      {data.can_edit && !full && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="block min-w-48 flex-1 text-xs font-medium">
            {t("Document type")}
            <select value={kind} onChange={(e) => setKind(e.target.value as DocumentKind)} className={`${field} mt-1`}>
              {DOCUMENT_KINDS.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.label)}
                </option>
              ))}
            </select>
          </label>
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(e) => void upload(e.target.files?.[0])}
          />
          <Button type="button" variant="outline" disabled={progress !== null} onClick={() => input.current?.click()}>
            {progress !== null ? <Loader2 className="animate-spin" /> : <Upload />}
            {progress !== null ? `${t("Uploading")} ${t(String(Math.round(progress * 100)))}%` : t("Upload a document")}
          </Button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {t("Photos (JPG, PNG, WebP) or PDFs up to 4 MB. Photos are made smaller before sending.")} {t(`${data.documents.length} / ${data.max_documents}`)}
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t(error)}
        </p>
      )}
    </section>
  );
}

function UpgradeSection({ onDone }: { onDone: (next: MyVerification) => void }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [farm, setFarm] = useState<FarmDraft>(EMPTY_FARM);
  const [rows, setRows] = useState<RegistrationDraft[]>([]);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Offer the registrations this type of farm usually has, until the farmer edits the list.
  useEffect(() => {
    if (!touched) setRows(suggestedRegistrations(farm.farm_type).map(emptyRegistration));
  }, [farm.farm_type, touched]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const problem = farmError(farm);
    if (problem) return setError(problem);
    const cleaned = cleanRegistrations(rows, "farm", farm.farm_type);
    if (cleaned.error) return setError(cleaned.error);
    setBusy(true);
    setError("");
    try {
      onDone(await verificationApi.upgrade(farmPayload(farm), cleaned.registrations));
      setOpen(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed p-5">
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 font-semibold">
            <Warehouse className="size-5 text-primary" aria-hidden />
            {t("Running a registered farm now?")}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("Change this account to a registered farm. Your listings, orders, reviews and wallet stay.")}
          </p>
        </div>
        <Button variant="outline" onClick={() => setOpen(true)}>
          {t("Change to a registered farm")}
        </Button>
      </section>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-5 rounded-xl border bg-card p-5" noValidate>
      <h2 className="font-semibold">{t("Change to a registered farm")}</h2>
      <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">
        {t("Your district agent will verify the farm again. Until then, your verified badge is removed.")}
      </p>
      <FarmDetailsFields value={farm} onChange={setFarm} disabled={busy} />
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t("Registrations")}</h3>
        <RegistrationRowsEditor
          rows={rows}
          onChange={(next) => {
            setRows(next);
            setTouched(true);
          }}
          sellerType="farm"
          farmType={farm.farm_type}
          disabled={busy}
        />
      </div>
      {error && (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {t(error)}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : <Warehouse />}
          {t("Change to a registered farm")}
        </Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>
          {t("Cancel")}
        </Button>
      </div>
    </form>
  );
}
