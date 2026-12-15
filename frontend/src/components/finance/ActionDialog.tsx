import { useId, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { ActionError } from "../trade/TradeBits";
import { fieldClass } from "../../lib/buyer";
import { parseAmount } from "../../lib/payment-format";

export interface ActionField {
  name: string;
  label: string;
  kind?: "text" | "textarea" | "amount";
  initial?: string;
  /** Minimum length for text, or "required" for an amount (an empty amount is 0 otherwise). */
  min?: number;
  optional?: boolean;
  hint?: string;
}

/**
 * One confirm-and-submit dialog for every admin finance action (approve, reject, complete,
 * reconcile...). Fields are checked lightly here; the server checks them again and its
 * message is shown when it refuses.
 */
export function ActionDialog(props: {
  open: boolean;
  title: string;
  description?: ReactNode;
  fields?: ActionField[];
  submitLabel: string;
  destructive?: boolean;
  children?: ReactNode;
  onClose: () => void;
  onSubmit: (values: Record<string, string>) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={props.open} onOpenChange={(next) => !next && !busy && props.onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        {/* Mounted on each open, so the fields start from their initial values every time. */}
        {props.open && <ActionForm {...props} busy={busy} setBusy={setBusy} />}
      </DialogContent>
    </Dialog>
  );
}

function ActionForm({
  title,
  description,
  fields = [],
  submitLabel,
  destructive,
  children,
  onClose,
  onSubmit,
  busy,
  setBusy,
}: {
  title: string;
  description?: ReactNode;
  fields?: ActionField[];
  submitLabel: string;
  destructive?: boolean;
  children?: ReactNode;
  onClose: () => void;
  onSubmit: (values: Record<string, string>) => Promise<void>;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const { t } = useLanguage();
  const id = useId();
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.name, f.initial ?? ""])),
  );
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const out: Record<string, string> = {};
    for (const field of fields) {
      const raw = (values[field.name] ?? "").trim();
      if (field.kind === "amount") {
        if (!raw && field.optional) {
          out[field.name] = "0";
          continue;
        }
        if (raw === "0" || raw === "0.00") {
          out[field.name] = "0";
          continue;
        }
        const parsed = parseAmount(raw);
        if (!parsed.ok) return setError(`${t(field.label)}: ${t(parsed.message)}`);
        out[field.name] = parsed.value;
      } else {
        if (!raw && field.optional) {
          out[field.name] = "";
          continue;
        }
        if (raw.length < (field.min ?? 1)) return setError(`${t(field.label)}: ${t("Please fill this in (at least 3 characters).")}`);
        out[field.name] = raw;
      }
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit(out);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
        <form onSubmit={submit} noValidate className="space-y-4">
          <DialogHeader>
            <DialogTitle>{t(title)}</DialogTitle>
            {description ? <DialogDescription>{description}</DialogDescription> : <DialogDescription className="sr-only">{t(title)}</DialogDescription>}
          </DialogHeader>
          {children}
          {fields.map((field) => (
            <div key={field.name}>
              <label htmlFor={`${id}-${field.name}`} className="text-sm font-medium">
                {t(field.label)}
                {field.optional && <span className="font-normal text-muted-foreground"> ({t("optional")})</span>}
              </label>
              {field.kind === "textarea" ? (
                <textarea
                  id={`${id}-${field.name}`}
                  rows={3}
                  maxLength={500}
                  className={fieldClass}
                  value={values[field.name] ?? ""}
                  onChange={(e) => setValues((v) => ({ ...v, [field.name]: e.target.value }))}
                />
              ) : (
                <input
                  id={`${id}-${field.name}`}
                  inputMode={field.kind === "amount" ? "decimal" : undefined}
                  autoComplete="off"
                  maxLength={field.kind === "amount" ? 14 : 100}
                  className={fieldClass}
                  value={values[field.name] ?? ""}
                  onChange={(e) => setValues((v) => ({ ...v, [field.name]: e.target.value }))}
                />
              )}
              {field.hint && <p className="mt-1 text-xs text-muted-foreground">{t(field.hint)}</p>}
            </div>
          ))}
          <ActionError message={error} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {t("Back")}
            </Button>
            <Button type="submit" variant={destructive ? "destructive" : "default"} disabled={busy}>
              {busy && <Loader2 className="animate-spin" />}
              {t(submitLabel)}
            </Button>
          </DialogFooter>
        </form>
  );
}
