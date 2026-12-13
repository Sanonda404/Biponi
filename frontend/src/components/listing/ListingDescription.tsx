import { useId, useState } from "react";
import { useLanguage } from "../language-context";
import { cn } from "../../lib/utils";

const LONG = 280;

/**
 * The farmer's own description of a listing, shown as written (it is never machine-
 * translated). Line breaks are kept; Bangla gets a relaxed line height so vowel signs and
 * conjuncts are not clipped.
 *
 * variant "short": at most two lines, for cards. variant "full": the whole text, with a
 * "Show more" toggle when it is long.
 */
export function ListingDescription({
  text,
  variant = "full",
  emptyText,
  className,
}: {
  text: string | null | undefined;
  variant?: "short" | "full";
  /** Shown when there is no description (a translation key); nothing is shown when omitted. */
  emptyText?: string;
  className?: string;
}) {
  const { t } = useLanguage();
  const id = useId();
  const [open, setOpen] = useState(false);
  const value = text?.trim() ?? "";
  if (!value) return emptyText ? <p className={cn("text-sm text-muted-foreground", className)}>{t(emptyText)}</p> : null;

  if (variant === "short") {
    return (
      <p className={cn("line-clamp-2 whitespace-pre-line break-words text-sm leading-relaxed text-muted-foreground", className)}>
        {value}
      </p>
    );
  }
  const long = value.length > LONG;
  return (
    <div className={className}>
      <p
        id={`${id}-text`}
        className={cn("whitespace-pre-line break-words text-sm leading-relaxed", long && !open && "line-clamp-5")}
      >
        {value}
      </p>
      {long && (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-text`}
          onClick={() => setOpen((current) => !current)}
          className="mt-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          {t(open ? "Show less" : "Show more")}
        </button>
      )}
    </div>
  );
}
