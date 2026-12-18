import { useState } from "react";
import { ChevronLeft, ChevronRight, Download, FileText, Trash2 } from "lucide-react";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import { useLanguage } from "../language-context";
import { mediaSrc } from "../../lib/media-api";
import { formatDate } from "../../lib/marketplace-query";
import { DOCUMENT_KINDS, formatFileSize } from "../../lib/seller-verification";
import type { DocumentOut } from "../../lib/verification-api";

const kindLabel = (kind: string) => DOCUMENT_KINDS.find((d) => d.value === kind)?.label ?? "Other document";

/**
 * Verification documents: photos as a gallery that opens full size (with previous / next),
 * PDFs as files to download. Links are short-lived signed links from the server; documents
 * are never public.
 */
export function DocumentGallery({
  documents,
  onRemove,
  busyId,
}: {
  documents: DocumentOut[];
  onRemove?: (doc: DocumentOut) => void;
  busyId?: string | null;
}) {
  const { t } = useLanguage();
  const images = documents.filter((d) => d.mime_type.startsWith("image/"));
  const files = documents.filter((d) => !d.mime_type.startsWith("image/"));
  const [open, setOpen] = useState<number | null>(null);

  if (documents.length === 0) {
    return <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{t("No documents yet.")}</p>;
  }

  const current = open === null ? null : images[open];
  return (
    <div className="space-y-3">
      {images.length > 0 && (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {images.map((doc, index) => (
            <li key={doc.document_id} className="overflow-hidden rounded-lg border bg-card">
              <button
                type="button"
                onClick={() => setOpen(index)}
                className="block aspect-[4/3] w-full bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`${t("Open")}: ${t(kindLabel(doc.kind))}${doc.label ? `, ${doc.label}` : ""}`}
              >
                <img src={mediaSrc(doc.url)} alt="" loading="lazy" className="size-full object-cover" />
              </button>
              <DocumentMeta doc={doc} onRemove={onRemove} busy={busyId === doc.document_id} />
            </li>
          ))}
        </ul>
      )}
      {files.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {files.map((doc) => (
            <li key={doc.document_id} className="flex flex-wrap items-center gap-3 p-3">
              <FileText className="size-6 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0 flex-1">
                <DocumentMeta doc={doc} onRemove={onRemove} busy={busyId === doc.document_id} bare />
              </div>
              <Button asChild variant="outline" size="sm">
                <a href={mediaSrc(doc.download_url)} rel="noopener noreferrer">
                  <Download />
                  {t("Download PDF")}
                </a>
              </Button>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={current !== null} onOpenChange={(value) => !value && setOpen(null)}>
        {current && open !== null && (
          <DialogContent className="max-w-4xl">
            <DialogTitle>{t(kindLabel(current.kind))}</DialogTitle>
            <DialogDescription>
              {current.label ? `${current.label} · ` : ""}
              {t(`${open + 1} / ${images.length}`)}
            </DialogDescription>
            <div className="grid max-h-[70vh] place-items-center overflow-auto rounded-lg bg-muted">
              <img src={mediaSrc(current.url)} alt={t(kindLabel(current.kind))} className="max-h-[70vh] w-auto object-contain" />
            </div>
            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={open === 0}
                onClick={() => setOpen((i) => (i === null ? i : i - 1))}
              >
                <ChevronLeft />
                {t("Previous")}
              </Button>
              <Button asChild variant="ghost" size="sm">
                <a href={mediaSrc(current.download_url)} rel="noopener noreferrer">
                  <Download />
                  {t("Download")}
                </a>
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={open >= images.length - 1}
                onClick={() => setOpen((i) => (i === null ? i : i + 1))}
              >
                {t("Next")}
                <ChevronRight />
              </Button>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}

function DocumentMeta({
  doc,
  onRemove,
  busy,
  bare = false,
}: {
  doc: DocumentOut;
  onRemove?: (doc: DocumentOut) => void;
  busy: boolean;
  bare?: boolean;
}) {
  const { t } = useLanguage();
  return (
    <div className={bare ? "flex items-start justify-between gap-2" : "flex items-start justify-between gap-2 p-2"}>
      <div className="min-w-0 text-xs">
        <p className="truncate font-medium">{t(kindLabel(doc.kind))}</p>
        <p className="truncate text-muted-foreground">
          {doc.label ? `${doc.label} · ` : ""}
          {t(formatFileSize(doc.size_bytes))} · {t(formatDate(doc.created_at))}
        </p>
      </div>
      {onRemove && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7 shrink-0 text-destructive"
          disabled={busy}
          onClick={() => onRemove(doc)}
          aria-label={`${t("Remove")}: ${t(kindLabel(doc.kind))}`}
        >
          <Trash2 />
        </Button>
      )}
    </div>
  );
}
