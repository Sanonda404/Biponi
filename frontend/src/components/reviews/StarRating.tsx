// Stars for showing and choosing a rating (Milestone 7).
import { useId } from "react";
import { Star, StarHalf } from "lucide-react";
import { useLanguage } from "../language-context";
import { cn } from "../../lib/utils";
import { starFill } from "../../lib/review-format";

const SIZES = { sm: "size-3.5", md: "size-4", lg: "size-6" } as const;

/** Read-only stars, e.g. 4.5 -> four and a half. Announced as "4.5 out of 5 stars". */
export function StarDisplay({
  value,
  size = "md",
  className,
}: {
  value: number;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const { t } = useLanguage();
  return (
    <span
      role="img"
      aria-label={t(`${Number.isInteger(value) ? value : value.toFixed(1)} out of 5 stars`)}
      className={cn("inline-flex items-center gap-0.5 text-amber-500", className)}
    >
      {starFill(value).map((fill, i) =>
        fill === "half" ? (
          <span key={i} className="relative inline-flex">
            <Star className={cn(SIZES[size], "text-muted-foreground/40")} aria-hidden />
            <StarHalf className={cn(SIZES[size], "absolute inset-0 fill-current")} aria-hidden />
          </span>
        ) : (
          <Star
            key={i}
            aria-hidden
            className={cn(SIZES[size], fill === "full" ? "fill-current" : "text-muted-foreground/40")}
          />
        ),
      )}
    </span>
  );
}

/**
 * Choose 1 to 5 stars. Native radio buttons (arrow keys move between stars; Tab leaves the
 * group), each with a spoken label. `allowClear` lets the same star be chosen again to clear
 * an optional rating (category ratings).
 */
export function StarInput({
  value,
  onChange,
  label,
  size = "lg",
  invalid = false,
  disabled = false,
  describedBy,
}: {
  value: number;
  onChange: (value: number) => void;
  label: string;
  size?: keyof typeof SIZES;
  invalid?: boolean;
  disabled?: boolean;
  describedBy?: string;
}) {
  const { t } = useLanguage();
  const name = useId();
  return (
    <fieldset
      className="min-w-0"
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      disabled={disabled}
    >
      <legend className="sr-only">{t(label)}</legend>
      <div className="flex items-center gap-1">
        {[1, 2, 3, 4, 5].map((stars) => {
          const active = value >= stars;
          return (
            <label
              key={stars}
              className={cn(
                "group relative inline-flex min-h-9 min-w-9 cursor-pointer items-center justify-center rounded-md",
                "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                disabled && "cursor-not-allowed opacity-60",
              )}
            >
              <input
                type="radio"
                name={name}
                value={stars}
                checked={value === stars}
                onChange={() => onChange(stars)}
                onClick={() => {
                  // Clicking the chosen star again clears it (radio inputs never fire onChange then).
                  if (value === stars) onChange(0);
                }}
                className="sr-only"
                aria-label={t(stars === 1 ? "1 star" : `${stars} stars`)}
              />
              <Star
                aria-hidden
                className={cn(
                  SIZES[size],
                  "transition-colors",
                  active ? "fill-amber-500 text-amber-500" : "text-muted-foreground/50 group-hover:text-amber-400",
                )}
              />
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
