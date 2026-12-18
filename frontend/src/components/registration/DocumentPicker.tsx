import { useId, useRef, useState } from "react";
import { FileText, ImageIcon, Lock, Trash2, Upload } from "lucide-react";
import { Button } from "../ui/button";
import { useLanguage } from "../language-context";
import { field } from "../market-ui";
import { DOCUMENT_KINDS, documentFileError, formatFileSize, type DocumentKind } from "../../lib/seller-verification";

export interface QueuedDocument {
  key: string;
  file: File;
  kind: DocumentKind;
  label: string;
}

let counter = 0;

/**
 * Choose certificates, licences and farm photos. In sign-up the files wait here and are sent
 * right after the account is created ("My verification" sends them straight away instead).
 * Files are checked for type and size before anything is sent.
 */
export function DocumentPicker({
  queued,
  onChange,
  max,
  disabled = false,
}: {
  queued: QueuedDocument[];
  onChange: (next: QueuedDocument[]) => void;
  max: number;
  disabled?: boolean;
}) {
  const { t } = useLanguage();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<DocumentKind>("certificate");
  const [problem, setProblem] = useState<string | null>(null);

  function add(files: FileList | null) {
    if (!files?.length) return;
    const next = [...queued];
    let firstProblem: string | null = null;
    for (const file of Array.from(files)) {
      if (next.length >= max) {
        firstProblem ??= "You have reached the document limit.";
        break;
      }
      const error = documentFileError(file);
      if (error) {
        firstProblem ??= error;
        continue;
      }
      next.push({ key: `doc-${++counter}`, file, kind, label: "" });
    }
    setProblem(firstProblem);
    onChange(next);
    if (input.current) input.current.value = "";
  }

  return (
    <div className="space-y-3">
      <p className="flex items-start gap-2 rounded-lg bg-secondary/60 p-3 text-xs text-secondary-foreground">
        <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        {t("Documents are private. Only your district agent and Biponi administrators can open them.")}
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="block min-w-48 flex-1 text-xs font-medium">
          {t("Document type")}
          <select
            value={kind}
            disabled={disabled}
            onChange={(e) => setKind(e.target.value as DocumentKind)}
            className={`${field} mt-1`}
          >
            {DOCUMENT_KINDS.map((option) => (
              <option key={option.value} value={option.value}>
                {t(option.label)}
              </option>
            ))}
          </select>
        </label>
        <input
          ref={input}
          id={`${id}-file`}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,application/pdf"
          className="sr-only"
          disabled={disabled || queued.length >= max}
          onChange={(e) => add(e.target.files)}
        />
        <Button
          type="button"
          variant="outline"
          disabled={disabled || queued.length >= max}
          onClick={() => input.current?.click()}
        >
          <Upload />
          {t("Choose files")}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {t("Photos (JPG, PNG, WebP) or PDFs up to 4 MB. Photos are made smaller before sending.")}{" "}
        {t(`${queued.length} / ${max}`)}
      </p>
      {problem && (
        <p role="alert" className="text-xs text-destructive">
          {t(problem)}
        </p>
      )}
      {queued.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {queued.map((doc) => {
            const Icon = doc.file.type === "application/pdf" ? FileText : ImageIcon;
            return (
              <li key={doc.key} className="flex flex-wrap items-center gap-3 p-3 text-sm">
                <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{doc.file.name}</p>
                  <p className="text-xs text-muted-foreground">{t(formatFileSize(doc.file.size))}</p>
                </div>
                <select
                  aria-label={`${t("Document type")}: ${doc.file.name}`}
                  value={doc.kind}
                  disabled={disabled}
                  onChange={(e) =>
                    onChange(queued.map((d) => (d.key === doc.key ? { ...d, kind: e.target.value as DocumentKind } : d)))
                  }
                  className={`${field} w-auto`}
                >
                  {DOCUMENT_KINDS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {t(option.label)}
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={disabled}
                  aria-label={`${t("Remove")}: ${doc.file.name}`}
                  onClick={() => onChange(queued.filter((d) => d.key !== doc.key))}
                >
                  <Trash2 />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
